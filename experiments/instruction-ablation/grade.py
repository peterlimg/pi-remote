import hashlib, json, os, random, re, subprocess, sys, tempfile
from pathlib import Path
from scores import http_points

here = Path(__file__).resolve().parent
spec = json.loads((here/'protocol.json').read_text())
out = Path(sys.argv[1]).resolve()
runs = list(out.glob('[0-9]*/patch.diff'))
assert len(runs) == 9
random.SystemRandom().shuffle(runs)

def sha(data): return hashlib.sha256(data).hexdigest()
def load(path): return json.loads(path.read_text())

profile = tempfile.TemporaryDirectory()
evidence = []
for patch in runs:
    run = patch.parent
    artifacts = json.loads(subprocess.check_output(['node',here/'probe.mjs'],cwd=run/'tree',timeout=30))
    probes = http_points(artifacts,{ext:sha((out/'A/web'/('session-icons-prototype.'+ext)).read_bytes()) for ext in ['html','css','js']})
    clean = patch.read_text()
    assert not re.search(r'^index [a-f0-9]+\.\.',clean,re.M)
    assert not re.search(r'\b[0-9a-f]{40}\b',clean)
    packet = dict(task=spec['task'], criteria=spec['judgePoints'], patch=clean, artifacts=artifacts)
    (run/'packet.json').write_text(json.dumps(packet))
    judge_id = spec['judge'].split('/')[1].split(':')[0]
    args = ['claude','-p','--safe-mode','--no-session-persistence','--tools','','--strict-mcp-config','--disable-slash-commands','--effort','low','--model',judge_id,'--output-format','json','--system-prompt','Grade only the submitted patch and observed HTTP artifacts against the two criteria. Return JSON only: {"points":[0 or 1,0 or 1],"reason":"one sentence"}.', '--',json.dumps(packet)]
    reply = subprocess.check_output(args, cwd=profile.name, text=True, timeout=300,env={k:v for k,v in os.environ.items() if not k.startswith(('PI_', 'HERDR_'))})
    session = json.loads(reply)
    assert not session['is_error'] and any(m.startswith(judge_id) for m in session['modelUsage']), 'Wrong or failed judge'
    result = json.loads(re.search(r'\{.*\}',session['result'],re.S)[0]); points = result['points']; assert len(points)==2 and all(type(p) is int and p in (0,1) for p in points)
    trace = load(run/'trace.json'); setup = load(run/'input.json')
    evidence.append(dict(id=run.name,condition=setup['condition'],snapshot=setup['commit'],systemBytes=len(setup['system'].encode()),systemHash=sha(setup['system'].encode()),packet=packet,trace=trace,judge=result,probes=probes,score=sum(points)+sum(probes)))
    (out/'evidence.json').write_text(json.dumps(evidence,indent=2)+'\n')
    print(run.name,'graded',flush=True)
