import collections, gzip, hashlib, json, os, re, statistics, subprocess, tempfile
from pathlib import Path
from scores import http_points

here = Path(__file__).resolve().parent
spec = json.loads((here/'protocol.json').read_text())
runs = json.loads(gzip.decompress((here/'evidence.json.gz').read_bytes()))

def git(*args): return subprocess.check_output(['git',*args],cwd=here.parents[1])
def sha(data): return hashlib.sha256(data).hexdigest()

baseline = spec['baseline']
with tempfile.TemporaryDirectory() as objects:
    original = git('rev-parse','--path-format=absolute','--git-path','objects').decode().strip()
    env = {**os.environ, 'GIT_OBJECT_DIRECTORY':objects, 'GIT_ALTERNATE_OBJECT_DIRECTORIES':original}
    subprocess.run(['git','index-pack','--stdin'],input=(here/'snapshots.pack').read_bytes(),env=env,cwd=here,check=True,stdout=subprocess.DEVNULL)
    for condition, rev in set((r['condition'],r['snapshot']) for r in runs):
        delta = subprocess.check_output(['git','diff','--no-renames','--name-only','-z',baseline,rev],env=env,cwd=here.parents[1]).decode().split('\0')[:-1]
        assert (not delta)==(condition=='A') and all(p.endswith('.md') or p.startswith('.agents/skills/') for p in delta)
paths = git('ls-tree','-r','--name-only','-z',baseline).decode().rstrip('\0').split('\0')
base = lambda p: git('show',baseline+':'+p).decode()
root = base('AGENTS.md'); totals = collections.defaultdict(list)
for run in runs:
    cond = run['condition']; active = paths[:]; state = {}
    if cond!='A':
        domain = {'docs/coordinator.md','docs/assistant.md','docs/session-lifecycle.md','DESIGN.md','PRODUCT.md'} if cond=='B' else set()
        active = [p for p in paths if not p.startswith('.agents/skills/') and (not p.endswith('.md') or p in domain or p=='AGENTS.md')]
        state['AGENTS.md'] = root[root.index('## Architecture boundaries'):] if cond=='B' else spec['minimalRoot']
    system = 'Edit this isolated checkout only. Do not commit, push or deploy. Only the registered tools are available.\n'+state.get('AGENTS.md',root)
    skills = {p:re.search(r'^description: (.+)$',base(p),re.M)[1] for p in sorted(active,key=Path) if p.endswith('/SKILL.md')}
    if skills: system += '\nAvailable skills (read the file to use it):\n'+json.dumps(skills)
    assert sha(system.encode())==run['systemHash'] and len(system.encode())==run['systemBytes']
    # Git's index order for ls-files is lexical even where ls-tree uses directory order.
    returned = 0; opened = []
    for event in run['trace']:
        assert event['ok']; tool = event['tool']; a = event['args']
        if tool=='list': response = '\n'.join(p for p in sorted(active) if a['contains'] in p)
        else:
            p = a['path']; assert p in active and not p.startswith('.agents/skills/')
            original = state[p] if p in state else base(p)
            if tool=='read': response = original; opened.append(p)
            else:
                assert tool=='edit' and original.count(a['old'])==1
                state[p] = original.replace(a['old'],a['replacement']); response = 'Applied'
        response = response.encode('utf-16-le')[:200000].decode('utf-16-le'); returned += len(response.encode())
        assert sha(json.dumps([{'type':'text','text':response}],sort_keys=True).encode())==event['resultHash'], (run['id'],event)
    expected = {ext:sha(git('show',baseline+':web/session-icons-prototype.'+ext)) for ext in ['html','css','js']}
    assert run['probes']==http_points(run['packet']['artifacts'],expected)
    assert run['score']==sum(run['probes'])+sum(run['judge']['points'])
    totals[cond].append([run['score'],len(run['trace']),len(system.encode())+returned]); print(run['id'],cond,run['score'],len(run['trace']),returned,[p for p in opened if p.endswith('.md')])
assert {k:len(v) for k,v in totals.items()}=={'A':3,'B':3,'C':3}
for cond,r in sorted(totals.items()): print(cond,'median score / calls / custom prompt + returned UTF-8 bytes:',*[statistics.median(column) for column in zip(*r)])
