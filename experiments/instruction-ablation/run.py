import hashlib, json, os, random, re, shutil, subprocess, sys, tempfile
from pathlib import Path

here = Path(__file__).resolve().parent
spec = json.loads((here/'protocol.json').read_text())
out = Path(sys.argv[1]).resolve()
out.mkdir(mode=0o700, exist_ok=False)

def cmd(*args, cwd=None):
    return subprocess.check_output(args, cwd=cwd).decode().strip()

def dump(path, obj):
    path.write_text(json.dumps(obj, indent=2) + '\n')

def digest(data):
    return hashlib.sha256(data).hexdigest()

profile = tempfile.TemporaryDirectory()
agent = Path(profile.name)
(agent/'auth.json').symlink_to(Path.home()/'.pi/agent/auth.json')
env = {k:v for k,v in os.environ.items() if not k.startswith(('PI_', 'HERDR_'))}
common = ['pi','-p','--mode','json','--no-session','--agent-dir',str(agent),'--offline','--no-context-files','--no-extensions','--no-skills','--no-themes','--no-prompt-templates','--no-mcp']

def model(cwd, model, system, prompt, solve):
    tools = ['--no-builtin-tools','-e',str(here/'files.mjs'),'--tools','list,read,edit'] if solve else ['--no-tools']
    p = subprocess.run(common + tools + ['--model', model, '--system-prompt',system, '--',prompt], cwd=cwd, env=env, capture_output=True, text=True, timeout=300)
    events = [json.loads(l) for l in p.stdout.splitlines() if l.startswith('{')]
    msgs = [e['message'] for e in events if e.get('type')=='message_end' and e['message']['role']=='assistant']
    if p.returncode or not msgs or msgs[-1]['stopReason'] in ('error','aborted'):
        raise RuntimeError(str((p.returncode,p.stderr[-1000:],msgs[-1].get('errorMessage') if msgs else 'no completion')))
    calls = []
    for e in events:
        if e.get('type') == 'tool_execution_start':
            if not solve or e['toolName'] not in ('list','read','edit'): raise RuntimeError('Unexpected tool')
            calls.append(dict(id=e['toolCallId'],tool=e['toolName'],args=e['args']))
        if e.get('type') == 'tool_execution_end':
            call = next(c for c in calls if c['id']==e['toolCallId'])
            call.update(ok=not e.get('isError'),resultHash=digest(json.dumps(e['result']['content'],sort_keys=True).encode()))
    return calls, ''.join(c.get('text','') for c in msgs[-1]['content'] if c['type']=='text')

stable = None
for cond in 'ABC':
    d = out/cond
    d.mkdir()
    archive = out/'base.tar'
    subprocess.run(['git','archive','-o',str(archive),spec['baseline']],cwd=here.parents[1],check=True)
    cmd('tar','xf',str(archive),cwd=d)
    if cond != 'A':
        root = (d/'AGENTS.md').read_text()
        for f in d.rglob('*.md'):
            if cond=='B' and str(f.relative_to(d)) in ['docs/coordinator.md','docs/assistant.md','docs/session-lifecycle.md','DESIGN.md','PRODUCT.md']: continue
            f.unlink()
        for f in (d/'.agents/skills').iterdir(): f.unlink()
        (d/'AGENTS.md').write_text('## Architecture boundaries'+root.split('## Architecture boundaries')[1] if cond=='B' else spec['minimalRoot'])
    cmd('git','init','-q',cwd=d); cmd('git','add','-f','.',cwd=d); cmd('git','commit','-qS','-m','Snapshot',cwd=d)
    manifest = [l for l in cmd('git','ls-files','-s',cwd=d).splitlines() if not l.endswith('.md') and '\t.agents/skills/' not in l]
    if stable is None:
        assert cmd('git','rev-parse','HEAD^{tree}',cwd=d)==cmd('git','rev-parse',spec['baseline']+'^{tree}',cwd=here)
        stable = manifest
    assert stable == manifest

ids = random.SystemRandom().sample(range(10000,99999),9)
for cond, i in zip('CBABACACB', ids):
    run = out/str(i); run.mkdir(); tree = run/'tree'
    cmd('git','clone','-q','--no-local',str(out/cond),str(tree)); assert not cmd('git','status','--porcelain',cwd=tree)
    skills = {}
    for f in sorted(tree.rglob('SKILL.md')):
        s = f.read_text(); skills[str(f.relative_to(tree))] = re.search(r'^description: (.+)$',s,re.M)[1]
    system = 'Edit this isolated checkout only. Do not commit, push or deploy. Only the registered tools are available.\n' + (tree/'AGENTS.md').read_text()
    if skills: system += '\nAvailable skills (read the file to use it):\n' + json.dumps(skills)
    dump(run/'input.json',dict(condition=cond,commit=cmd('git','rev-parse','HEAD',cwd=tree),system=system,skills=skills))
    print(i, cond, 'start',flush=True)
    calls, note = model(tree,spec['solver'],system,spec['task'],True)
    dump(run/'trace.json',calls); (run/'note.txt').write_text(note)
    patch = cmd('git','diff','--no-color',cwd=tree)
    (run/'patch.diff').write_text(re.sub(r'^index [^\n]*\n','',patch,flags=re.M)+'\n')
    print(i, 'complete',flush=True)
