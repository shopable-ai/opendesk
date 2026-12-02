import importlib.util, json, pathlib, tempfile, subprocess
repo=pathlib.Path(__file__).resolve().parents[2]
p=repo/'apps/screen-recorder/openscreen-smoke.py'
work=repo/'.runtime/tests/screen-recorder'
work.mkdir(parents=True, exist_ok=True)
spec=importlib.util.spec_from_file_location('smoke',p); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)

assert not m.uses_web_runtime('/checkout/openscreen/electron/native/screencapturekit/.build/'
                              'release/openscreen-screencapturekit-helper')
assert m.uses_web_runtime('/Applications/OpenScreen.app/Contents/Frameworks/Electron Helper')
assert m.uses_web_runtime('/usr/local/bin/chromium')
assert m.uses_web_runtime('/opt/homebrew/bin/node')
print('Process executable classification PASS')

with tempfile.TemporaryDirectory(prefix='simulated-', dir=work) as tmp:
    root=pathlib.Path(tmp)
    script=root/'fake-helper'
    cases={
      'normal':('print(json.dumps({"event":"recording-started"}), flush=True)\nassert sys.stdin.readline()=="stop\\n"\nprint(json.dumps({"event":"recording-stopped","screenPath":r["outputs"]["screenPath"]}),flush=True)',True),
      'wrong-path':('print(json.dumps({"event":"recording-started"}), flush=True)\nassert sys.stdin.readline()=="stop\\n"\nprint(json.dumps({"event":"recording-stopped","screenPath":"wrong"}),flush=True)',False),
      'early-stop':('print(json.dumps({"event":"recording-started"}), flush=True)\nprint(json.dumps({"event":"recording-stopped","screenPath":r["outputs"]["screenPath"]}),flush=True)',False),
      'writer-error':('print(json.dumps({"event":"error","code":"writer-failed"}),flush=True)',False),
      'nonzero-exit':('print(json.dumps({"event":"recording-started"}), flush=True)\nassert sys.stdin.readline()=="stop\\n"\nprint(json.dumps({"event":"recording-stopped","screenPath":r["outputs"]["screenPath"]}),flush=True)\nsys.exit(1)',False),
    }
    for name,(body,expected) in cases.items():
        script.write_text('#!/usr/bin/env python3\nimport sys,json\nr=json.loads(sys.argv[1])\n'+body+'\n'); script.chmod(0o700)
        d=root/name; d.mkdir(); req={'source':{'displayId':1},'outputs':{'screenPath':str(d/'capture.mp4')}}
        try: m.capture(script,req,d,seconds=.15); actual=True
        except Exception as ex: actual=False; print(name,'rejected:',str(ex))
        assert actual==expected,(name,actual,expected)
        print(name,'PASS (simulated protocol)')
    video=root/'synthetic.mp4'
    subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','testsrc2=size=320x240:rate=15','-t','10','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
    assert m.verify_video(video)['streams'][0]['codec_name']=='h264'
    print('synthetic H264 MP4 decode PASS (not screen capture)')
    bad=root/'bad.mp4'; bad.write_bytes(b'not a movie')
    try: m.verify_video(bad)
    except Exception: print('invalid media rejected PASS')
    else: raise AssertionError('invalid media accepted')
