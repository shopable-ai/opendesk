package automation

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"opendesk/internal/appautomation"
)

// Exercise the private Goja owner/Promise bridge without launching a desktop app.
func TestAppAutomationOwnerLoopAndSynchronousFences(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	root, err := filepath.EvalSymlinks(os.Getenv("HOME"))
	if err != nil {
		t.Fatal(err)
	}
	manifest := filepath.Join(root, "opendesk.app.json")
	if err := os.WriteFile(manifest, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	ctx = appautomation.WithPackage(ctx, root, "test.owner", "1.0.0", manifest, []byte("fixture"))
	loop := eventloop.NewEventLoop(eventloop.EnableConsole(false))
	loop.Start()
	defer loop.Terminate()
	runtimeBridge := &AppShellRuntime{context: ctx, loop: loop}
	registered := make(chan error, 1)
	if !loop.RunOnLoop(func(rt *goja.Runtime) {
		runtimeBridge.runtime = rt
		if err := rt.Set("bridge", runtimeBridge.automationAPI()); err != nil {
			registered <- err
			return
		}
		if err := rt.Set("libraryPath", filepath.Join(root, "library.json")); err != nil {
			registered <- err
			return
		}
		_, err := rt.RunString(`
    const inputSchema = {type:'object', properties:{}, additionalProperties:false};
    const outputSchema = {type:'object', properties:{writes:{type:'integer'}}, required:['writes'], additionalProperties:false};
    let writes=0;
    const operation = (name, scope, handler) => ({name,version:1,inputSchema,outputSchema,scopes:[scope],handler});
    const registered = bridge.register({libraryPath,operations:[
      operation('demo.read','metadata.read',async (_, ctx) => {
        if (typeof ctx.identity.processStart !== 'string' || !ctx.grantId || bridge.monotonicMs() < 0) throw new Error('bad identity');
        await Promise.resolve();
        return ctx.fence(() => ({writes}));
      }),
      operation('demo.invalid','config.write',(_, ctx) => ctx.replace(async () => { ++writes })),
      operation('demo.write','config.write',async (_, ctx) => {
        if (!await ctx.replace(() => { ++writes })) throw new Error('replacement skipped');
        try { ctx.commit(() => { ++writes }); }
        catch (err) { if (err.code === 'COMMIT_ALREADY_ENTERED') return {writes}; throw err; }
        throw new Error('second replacement entered');
      }),
    ]});
    if (!registered.ref || registered.identity.generation !== registered.ref) throw new Error('bad registration');
  `)
		registered <- err
	}) {
		t.Fatal("could not queue registration")
	}
	if err := <-registered; err != nil {
		t.Fatal(err)
	}
	defer func() { runtimeBridge.automationHost.Close(); runtimeBridge.automationHost.Wait() }()
	c := appautomation.NewClient()
	instances, err := c.List(ctx)
	if err != nil || len(instances) != 1 {
		t.Fatalf("list: %v %v", instances, err)
	}
	ref := instances[0].Ref
	file := filepath.Join(root, "automation.cred")
	if _, err := c.Grant(ctx, ref, root, "owner-test", file, []appautomation.Scope{appautomation.ScopeMetadataRead, appautomation.ScopeConfigWrite}); err != nil {
		t.Fatal(err)
	}
	call := func(operation, want string) {
		t.Helper()
		out, err := c.Call(ctx, ref, root, operation, file, json.RawMessage("{}"))
		if err != nil || string(out) != want {
			t.Fatalf("%s: %s %v", operation, out, err)
		}
	}
	_, err = c.Call(ctx, ref, root, "demo.invalid", file, json.RawMessage("{}"))
	var wire *appautomation.Error
	if !errors.As(err, &wire) || wire.Code != "INVALID_CALLBACK" {
		t.Fatalf("async commit callback: %v", err)
	}
	call("demo.read", `{"writes":0}`)
	call("demo.write", `{"writes":1}`)
	call("demo.read", `{"writes":1}`)
}

func TestAppAutomationOperationSelfDescriptionRegistration(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	root, err := filepath.EvalSymlinks(os.Getenv("HOME"))
	if err != nil {
		t.Fatal(err)
	}
	manifest := filepath.Join(root, "opendesk.app.json")
	if err := os.WriteFile(manifest, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	ctx = appautomation.WithPackage(ctx, root, "test.describe", "1.0.0", manifest, []byte("fixture"))
	loop := eventloop.NewEventLoop(eventloop.EnableConsole(false))
	loop.Start()
	defer loop.Terminate()

	done := make(chan error, 1)
	if !loop.RunOnLoop(func(rt *goja.Runtime) {
		bridge := &AppShellRuntime{context: ctx, loop: loop, runtime: rt}
		_ = rt.Set("bridge", bridge.automationAPI())
		_ = rt.Set("libraryPath", filepath.Join(root, "library.json"))
		_, err := rt.RunString(`
      const inputSchema = {type:'object', properties:{delta:{type:'integer',minimum:1}}, required:['delta'], additionalProperties:false};
      const outputSchema = {type:'object', properties:{count:{type:'integer'}}, required:['count'], additionalProperties:false};
      const expectFail = (name, op) => {
        let failed = false;
        try { bridge.register({libraryPath, operations:[op]}); }
        catch (err) { failed = err && err.code === 'REGISTRATION_FAILED'; }
        if (!failed) throw new Error('expected REGISTRATION_FAILED for ' + name);
      };
      expectFail('null description', {name:'bad.one',version:1,description:null,inputSchema,outputSchema,scopes:['metadata.read'],handler:()=>({count:0})});
      expectFail('empty annotations', {name:'bad.two',version:1,annotations:{},inputSchema,outputSchema,scopes:['metadata.read'],handler:()=>({count:0})});
      expectFail('unknown annotation', {name:'bad.three',version:1,annotations:{custom:true},inputSchema,outputSchema,scopes:['metadata.read'],handler:()=>({count:0})});
      expectFail('bad example input', {name:'bad.four',version:1,examples:[{input:{delta:0}}],inputSchema,outputSchema,scopes:['metadata.read'],handler:()=>({count:0})});

      bridge.register({libraryPath, operations:[{
        name:'counter.add',
        version:1,
        description:'Add delta to the counter.',
        annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false},
        examples:[{name:'add-two',description:'Increment by 2',input:{delta:2},output:{count:2}}],
        inputSchema,
        outputSchema,
        scopes:['config.write'],
        handler:(input)=>({count:input.delta}),
      }]});
      if (!bridge) throw new Error('missing bridge');
    `)
		if err != nil {
			done <- err
			return
		}
		if bridge.automationHost == nil {
			done <- errors.New("automationHost was not registered")
			return
		}
		t.Cleanup(func() { bridge.automationHost.Close(); bridge.automationHost.Wait() })
		done <- nil
	}) {
		t.Fatal("could not schedule test")
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	instances, err := appautomation.NewClient().List(ctx)
	if err != nil || len(instances) != 1 || len(instances[0].Operations) != 1 {
		t.Fatalf("list: %v %+v", err, instances)
	}
	op := instances[0].Operations[0]
	if op.Description != "Add delta to the counter." || op.Annotations == nil || op.Annotations.ReadOnlyHint == nil || *op.Annotations.ReadOnlyHint || len(op.Examples) != 1 {
		t.Fatalf("unexpected registered metadata: %+v", op)
	}
}
