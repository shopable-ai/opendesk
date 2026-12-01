package browsercli

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"opendesk/internal/browserai"
	"opendesk/internal/browserbridge"
	"opendesk/internal/localagent"
)

func IsCommand(args []string) bool {return len(args)>0 && args[0]=="browser"}

func readLocalAgentCommandFile(filename, reviewedSHA256 string) ([]byte, error) {
	if digest, err := hex.DecodeString(reviewedSHA256); err != nil || len(digest) != sha256.Size {
		return nil, errors.New("E_LOCAL_AGENT_COMMAND_SHA256: provide the SHA-256 of the reviewed command bytes")
	}
	info, err := os.Stat(filename)
	if err != nil || !info.Mode().IsRegular() || info.Size() > localagent.MaxRequestBytes {
		return nil, errors.New("E_LOCAL_AGENT_COMMAND_FILE")
	}
	file, err := os.Open(filename)
	if err != nil {
		return nil, errors.New("E_LOCAL_AGENT_COMMAND_FILE")
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return nil, errors.New("E_LOCAL_AGENT_COMMAND_FILE")
	}
	data, err := io.ReadAll(io.LimitReader(file, localagent.MaxRequestBytes+1))
	if err != nil || len(data) == 0 || len(data) > localagent.MaxRequestBytes {
		return nil, errors.New("E_LOCAL_AGENT_COMMAND_FILE")
	}
	digest := sha256.Sum256(data)
	if !strings.EqualFold(hex.EncodeToString(digest[:]), reviewedSHA256) {
		return nil, errors.New("E_LOCAL_AGENT_COMMAND_SHA256: command bytes differ from the reviewed file")
	}
	return data, nil
}
func writeJSON(w io.Writer,v any) {
	encoder:=json.NewEncoder(w)
	encoder.SetIndent("","  ")
	_ = encoder.Encode(v)
}
func errCode(err error) string {
	if err==nil{return ""}
	var call *browserbridge.CallError
	if errors.As(err,&call){return call.Code}
	s:=err.Error()
	if strings.HasPrefix(s,"E_"){return strings.SplitN(s,":",2)[0]}
	return "E_NATIVE_ERROR"
}
func exitError(out io.Writer,err error) int {
	v:=map[string]any{"code":errCode(err),"message":err.Error()}
	var call *browserbridge.CallError
	if errors.As(err,&call) && call.Outcome!=""{v["outcome"]=call.Outcome}
	var invocation *invocationError
	if errors.As(err,&invocation){v["requestId"]=invocation.requestID;if invocation.connectionID!=""{v["connectionId"]=invocation.connectionID;v["extensionId"]=invocation.extensionID};if invocation.recovery!=nil{v["recovery"]=invocation.recovery}}
	writeJSON(out,v)
	return 1
}
func parseOptions(args []string,allowed map[string]bool) (map[string]string,error) {
	opts:=make(map[string]string)
	for i:=0;i<len(args);i+=2 {
		if !strings.HasPrefix(args[i],"--") || !allowed[args[i]] || i+1>=len(args) || strings.HasPrefix(args[i+1],"--"){
			return nil,errors.New("E_SCHEMA: unsupported or incomplete option")
		}
		if _,exists:=opts[args[i]];exists{return nil,errors.New("E_SCHEMA: duplicate option")}
		opts[args[i]]=args[i+1]
	}
	return opts,nil
}
func asJSON(raw []byte) (map[string]json.RawMessage,error) {
	var m map[string]json.RawMessage
	if err:=json.Unmarshal(raw,&m);err!=nil || m==nil{return nil,browserbridge.ErrSchema}
	return m,nil
}
func doCall(method string, opts map[string]string, timeout time.Duration) (json.RawMessage, error) {
	params := map[string]json.RawMessage{}
	if file := opts["--file"]; file != "" {
		body, err := os.ReadFile(file)
		if err != nil {
			return nil, err
		}
		if len(body) > browserbridge.MaxBytes {
			return nil, browserbridge.ErrLimit
		}
		params, err = asJSON(body)
		if err != nil {
			return nil, err
		}
	}
	requestID := opts["--request-id"]
	if requestID == "" && len(params["requestId"]) > 0 {
		if err := json.Unmarshal(params["requestId"], &requestID); err != nil {
			return nil, browserbridge.ErrSchema
		}
	}
	delete(params, "requestId")
	if requestID == "" {
		var err error
		requestID, err = browserbridge.NewID()
		if err != nil {
			return nil, err
		}
	}
	if !browserbridge.RequestIDValid(requestID) {
		return nil, browserbridge.ErrSchema
	}
	if method=="request.get" && os.Getenv(browserbridge.ConnectionEnvironment)=="" {return nil,errors.New("E_CONNECTION_REQUIRED: request.get requires the original connection (or legacy)")}
 cfg,err:=browserbridge.LoadClient()
	if err!=nil{return nil,err}
 recovery, err := prepareAdmissionAt(&cfg,method, params, requestID)
	if err != nil {
		return nil, &invocationError{err:err, requestID:requestID, connectionID:cfg.ConnectionID,extensionID:cfg.ExtensionID}
	}
	payload, err := json.Marshal(params)
	if err != nil {
		return nil, err
	}
	reply, err := browserbridge.CallAt(context.Background(),cfg, method, payload, requestID, timeout)
	if err != nil {
		return nil, &invocationError{err:err,requestID:requestID,recovery:recovery,connectionID:cfg.ConnectionID,extensionID:cfg.ExtensionID}
	}
	var response struct {
		Error *struct {
			Code    string
			Outcome string
		} `json:"error"`
	}
	if json.Unmarshal(reply, &response) == nil && response.Error != nil && response.Error.Outcome == "OUTCOME_UNKNOWN" {
		return nil, &invocationError{err:&browserbridge.CallError{Code: response.Error.Code, Outcome: response.Error.Outcome},requestID:requestID,recovery:recovery,connectionID:cfg.ConnectionID,extensionID:cfg.ExtensionID}
	}
	if cfg.ConnectionID!="" {
  var envelope map[string]json.RawMessage
  if json.Unmarshal(reply,&envelope)!=nil{return nil,browserbridge.ErrSchema}
  envelope["connectionId"],_=json.Marshal(cfg.ConnectionID)
  envelope["extensionId"],_=json.Marshal(cfg.ExtensionID)
  reply,err=json.Marshal(envelope);if err!=nil{return nil,err}
 }
 return json.RawMessage(reply), nil
}
func Execute(args []string,stdout,stderr io.Writer) int {
	if len(args)>2 && args[0]=="browser" && args[1]=="--connection" {
		if len(args)<4{return exitError(stderr,browserbridge.ErrSchema)}
		if len(args)>4 && args[3]=="workspace" && args[4]=="local-agent-status" {return exitError(stderr,browserbridge.ErrSchema)}
		previous,set:=os.LookupEnv(browserbridge.ConnectionEnvironment)
		if err:=os.Setenv(browserbridge.ConnectionEnvironment,args[2]);err!=nil{return exitError(stderr,err)}
		defer func(){if set{_ = os.Setenv(browserbridge.ConnectionEnvironment,previous)}else{_ = os.Unsetenv(browserbridge.ConnectionEnvironment)}}()
		if _,err:=browserbridge.LoadConnection(args[2]);err!=nil{return exitError(stderr,err)}
		args=append([]string{"browser"},args[3:]...)
	}
    if !IsCommand(args) {
        return exitError(stderr,errors.New("E_CAPABILITY: browser [dev|setup|update|doctor|cleanup|native-host|workspace|project|ai|bridge.status|target.current|run.start|run.get|run.stop]"))
    }
    if len(args)==1 {return runBrowserDev(nil,stdout,stderr)}
    command,rest:=args[1],args[2:]
	if command=="connections" {
		if len(rest)!=0{return exitError(stderr,browserbridge.ErrSchema)}
		result,err:=browserbridge.Connections();if err!=nil{return exitError(stderr,err)}
		writeJSON(stdout,result);return 0
	}
	if command=="extension"{return runExtensionAuthorization(rest,stdout,stderr)}
    if command=="help"||command=="--help"||command=="-h" {
        if len(rest)!=0{return exitError(stderr,browserbridge.ErrSchema)}
        _,_=io.WriteString(stdout,devHelp)
        return 0
    }
    if command=="--version"||command=="-V"||command=="version" {
        if len(rest)!=0{return exitError(stderr,browserbridge.ErrSchema)}
        _,_=io.WriteString(stdout,"OpenDesk Browser CLI R17\n")
        return 0
    }
    if command=="dev" {return runBrowserDev(rest,stdout,stderr)}
    if command=="--read-only" {return runBrowserDev(args[1:],stdout,stderr)}
	if command=="files-mcp" {return runFilesMCP(rest,stdout,stderr)}
	if command=="socket" {return runSocketRecovery(rest,stdout,stderr)}
	if command=="workspace" {
		if len(rest)==0 || rest[0]=="help" || rest[0]=="--help" {
			writeJSON(stdout,map[string]any{"commands":[]string{
				"opendesk browser workspace add --path /absolute/existing/directory --access read-write",
				"opendesk browser workspace add --path /absolute/existing/directory --access read-only",
				"opendesk browser workspace list",
				"opendesk browser workspace revoke --workspace-id <workspace-id>",
				"opendesk browser --connection <id> workspace local-agent-authorize --workspace-id <id> --conversation-id <uuid> --return-mode <none|summary|full> [--command-file /reviewed/task.json --command-sha256 <reviewed-file-sha256> [--auto-repair one]]",
				"opendesk browser --connection <id> workspace local-agent-revoke --workspace-id <id> --conversation-id <uuid>",
				localAgentStatusUsage,
			},"note":"Grant an existing directory with workspace add. Review the exact ChatGPT command JSON and pass the file with the SHA-256 of those reviewed bytes. Add --auto-repair one to authorize one new prompt after the original conversation confirms the result. The repair uses the same thread and workspace with the same disclosure ceiling. Other turns require fresh command review. The extension receives only opaque workspace IDs."})
			return 0
		}
		action,fields:=rest[0],rest[1:]
		var result map[string]any
		var err error
		switch action {
		case "local-agent-status":
			return runLocalAgentStatus(fields, stdout, stderr)
		case "list":
			if len(fields)!=0{return exitError(stderr,browserbridge.ErrSchema)}
			result,err=browserbridge.WorkspaceList()
		case "add":
			opts,parseErr:=parseOptions(fields,map[string]bool{"--path":true,"--access":true})
			if parseErr!=nil{return exitError(stderr,parseErr)}
			result,err=browserbridge.WorkspaceAdd(opts["--path"],opts["--access"])
		case "revoke":
			opts,parseErr:=parseOptions(fields,map[string]bool{"--workspace-id":true})
			if parseErr!=nil{return exitError(stderr,parseErr)}
			result,err=browserbridge.WorkspaceRevoke(opts["--workspace-id"])
		case "local-agent-authorize", "local-agent-revoke":
			allowed:=map[string]bool{"--workspace-id":true,"--conversation-id":true}
			if action=="local-agent-authorize" {allowed["--return-mode"]=true;allowed["--command-file"]=true;allowed["--command-sha256"]=true;allowed["--auto-repair"]=true}
			opts,parseErr:=parseOptions(fields,allowed)
			if parseErr!=nil{return exitError(stderr,parseErr)}
			if action=="local-agent-authorize" {
				var command []byte
				filename, hasFile := opts["--command-file"]
				reviewedSHA256, hasDigest := opts["--command-sha256"]
				repair, allowOneRepair := opts["--auto-repair"]
				if allowOneRepair && (repair != "one" || !hasFile || !hasDigest) {
					return exitError(stderr, errors.New("E_LOCAL_AGENT_AUTO_REPAIR: --auto-repair one requires an exact reviewed command"))
				}
				if hasFile != hasDigest {
					return exitError(stderr, errors.New("E_LOCAL_AGENT_COMMAND_SHA256: command file and reviewed SHA-256 are required together"))
				}
				if hasFile {
					command, err = readLocalAgentCommandFile(filename, reviewedSHA256)
					if err != nil { return exitError(stderr, err) }
				}
				result,err=browserbridge.LocalAgentAuthorize("",opts["--workspace-id"],opts["--conversation-id"],opts["--return-mode"],command,allowOneRepair)
			} else {
				result,err=browserbridge.LocalAgentRevoke("",opts["--workspace-id"],opts["--conversation-id"])
			}
		default:
			return exitError(stderr,errors.New("E_CAPABILITY: workspace [add|list|revoke|local-agent-authorize|local-agent-revoke|local-agent-status|help]"))
		}
		if err!=nil{return exitError(stderr,err)}
		writeJSON(stdout,result);return 0
	}
	if command=="ai" {
		if len(rest)!=1||rest[0]!="doctor"{return exitError(stderr,errors.New("E_CAPABILITY: browser ai doctor"))}
		manager:=browserai.NewManager(browserai.Options{});defer manager.Close()
		result,err:=manager.Probe(context.Background())
		if err!=nil{return exitError(stderr,err)}
		writeJSON(stdout,result)
		if !result.ReadyForTurn{return 1};return 0
	}
	if command=="native-host"{
		// Chrome passes the caller origin as the first argv element. On Windows
		// it may also append --parent-window; Windows is not yet enabled.
		if len(rest)!=1{return exitError(stderr,browserbridge.ErrSchema)}
		cfg,err:=browserbridge.Load()
		if err!=nil{return exitError(stderr,err)}
		// A launcher started before a rolling update may load the new binding
		// afterwards. It must not advertise the newer executable's identity.
		executable,err:=os.Executable()
		if err==nil{executable,err=filepath.EvalSymlinks(executable)}
		if err!=nil{return exitError(stderr,err)}
		if executable!=cfg.Executable{return exitError(stderr,errors.New("E_NATIVE_RUNTIME_CHANGED"))}
		host,err:=browserbridge.NewConnectionHost(cfg,rest[0],os.Stdin,stdout)
		if err!=nil{return exitError(stderr,err)}
		// Chrome normally closes stdin when its Port is destroyed. OS shutdown
		// and an explicit SIGTERM instead require an owned socket cleanup;
		// Go's default signal disposition would skip Host.Run's defer.
		signals:=make(chan os.Signal,1)
		signal.Notify(signals,os.Interrupt,syscall.SIGTERM)
		finished:=make(chan struct{})
		defer signal.Stop(signals)
		go func(){
			select {
			case <-signals:host.Close()
			case <-finished:
			}
		}()
		err=host.Run()
		close(finished)
		if err!=nil{return exitError(stderr,err)}
		return 0
	}
	if command=="setup" || command=="update"{
		opts,err:=parseOptions(rest,map[string]bool{"--extension-id":true,"--browser":true,"--user-data-dir":true})
		if err!=nil{return exitError(stderr,err)}
		// Ordinary repeat setup/update needs no ID/profile arguments: use the
		// existing verified binding. Fresh official installs require a
		// release-pinned ID; unpublished builds fail closed with an explicit
		// diagnostic instead of inventing one.
		result,err:=browserbridge.SetupAutomatic(opts["--extension-id"],opts["--browser"],opts["--user-data-dir"],"")
		if err!=nil{return exitError(stderr,err)}
		writeJSON(stdout,result);return 0
	}
	if command=="project" {
		if len(rest)==0{return exitError(stderr,errors.New("E_CAPABILITY: project [add|list|revoke]"))}
		action,fields:=rest[0],rest[1:]
		switch action {
		case "list":
			if len(fields)!=0{return exitError(stderr,browserbridge.ErrSchema)}
			result,err:=browserbridge.ProjectList()
			if err!=nil{return exitError(stderr,err)}
			writeJSON(stdout,result);return 0
		case "add":
			opts,err:=parseOptions(fields,map[string]bool{
				"--path":true,"--runtime-kind":true,"--entry-format":true,"--site-origin":true})
			if err!=nil{return exitError(stderr,err)}
			entry:=opts["--entry-format"]
			if entry==""{entry="async-main"}
			result,err:=browserbridge.ProjectAdd(opts["--path"],opts["--runtime-kind"],entry,opts["--site-origin"])
			if err!=nil{return exitError(stderr,err)}
			writeJSON(stdout,result);return 0
		case "revoke":
			opts,err:=parseOptions(fields,map[string]bool{"--binding-id":true})
			if err!=nil{return exitError(stderr,err)}
			result,err:=browserbridge.ProjectRevoke(opts["--binding-id"])
			if err!=nil{return exitError(stderr,err)}
			writeJSON(stdout,result);return 0
		default:return exitError(stderr,errors.New("E_CAPABILITY: project [add|list|revoke]"))
		}
	}
	if command=="cleanup" || command=="uninstall"{
		if len(rest)!=0{return exitError(stderr,browserbridge.ErrSchema)}
		result,err:=browserbridge.Cleanup()
		if err!=nil{return exitError(stderr,err)}
		writeJSON(stdout,result);return 0
	}
	if command=="doctor"{
		if len(rest)!=0{return exitError(stderr,browserbridge.ErrSchema)}
		local:=browserbridge.Doctor()
		result:=map[string]any{"local":local,"connected":false}
		// A scoped Chrome process owns its own socket. The installation's
		// legacy socket can be absent while the scoped connection is ready.
		if local["installed"]==true{
			reply,err:=doCall("bridge.status",map[string]string{},3*time.Second)
			if err==nil{
				var resp map[string]json.RawMessage
				if json.Unmarshal(reply,&resp)==nil && len(resp["error"])==0{
					result["connected"]=true
					result["response"]=json.RawMessage(reply)
				}
			}else {result["error"]=map[string]string{"code":errCode(err)}}
		}
		writeJSON(stdout,result)
		if result["connected"]!=true{return 1}
		return 0
	}
	methods:=map[string]bool{"bridge.status":true,"target.current":true,"script.save":true,
		"run.start":true,"run.get":true,"run.stop":true,"page.preview":true,
		"page.get":true,"page.dispose":true,"request.get":true}
	if !methods[command]{return exitError(stderr,errors.New("E_CAPABILITY: unsupported browser command"))}
	opts,err:=parseOptions(rest,map[string]bool{"--file":true,"--request-id":true})
	if err!=nil{return exitError(stderr,err)}
	reply,err:=doCall(command,opts,145*time.Second)
	if err!=nil{return exitError(stderr,err)}
	if _,err=fmt.Fprintln(stdout,string(reply));err!=nil{return 1}
	var body map[string]json.RawMessage
	if json.Unmarshal(reply,&body)!=nil || len(body["error"])>0{return 1}
	return 0
}

func runSocketRecovery(args []string,stdout,stderr io.Writer) int {
	if len(args)==0{return exitError(stderr,errors.New("E_CAPABILITY: browser socket [recover|help]"))}
	if args[0]=="help" || args[0]=="--help" {
		if len(args)!=1{return exitError(stderr,browserbridge.ErrSchema)}
		writeJSON(stdout,map[string]any{
			"command":"opendesk browser socket recover --extension-id <id> [--expected-device <positive-decimal-uint64>] [--expected-inode <positive-decimal-uint64>] [--dry-run true|false] [--legacy-quiesced true|false]",
			"note":"Every flag requires a value. --dry-run defaults to false. Apply requires both expected identity values and --legacy-quiesced true. Legacy quiesced is the operator's explicit declaration that this instance's old Host and launchers have been safely quiesced; connection refusal or a new lock cannot establish it automatically. Recovery handles only the socket; it does not prove connection or a terminal outcome for an old AI request. Unknown AI requests may only be queried or stopped, never replayed.",
		})
		return 0
	}
	if args[0]!="recover"{return exitError(stderr,errors.New("E_CAPABILITY: browser socket [recover|help]"))}
	opts,err:=parseOptions(args[1:],map[string]bool{
		"--extension-id":true,"--expected-device":true,"--expected-inode":true,
		"--dry-run":true,"--legacy-quiesced":true,
	})
	if err!=nil{return exitError(stderr,err)}
	if !browserbridge.ExtensionIDValid(opts["--extension-id"]){return exitError(stderr,browserbridge.ErrSchema)}
	recovery:=browserbridge.SocketRecoveryOptions{ExtensionID:opts["--extension-id"]}
	for flag,target:=range map[string]*bool{"--dry-run":&recovery.DryRun,"--legacy-quiesced":&recovery.LegacyQuiesced} {
		if raw,exists:=opts[flag];exists {
			if raw!="true" && raw!="false"{return exitError(stderr,browserbridge.ErrSchema)}
			*target=raw=="true"
		}
	}
	for flag,target:=range map[string]*uint64{"--expected-device":&recovery.ExpectedDevice,"--expected-inode":&recovery.ExpectedInode} {
		if raw,exists:=opts[flag];exists {
			if raw==""{return exitError(stderr,browserbridge.ErrSchema)}
			for _,digit:=range raw{if digit<'0' || digit>'9'{return exitError(stderr,browserbridge.ErrSchema)}}
			value,parseErr:=strconv.ParseUint(raw,10,64)
			if parseErr!=nil || value==0{return exitError(stderr,browserbridge.ErrSchema)}
			*target=value
		}
	}
	ctx,cancel:=context.WithTimeout(context.Background(),3*time.Second)
	defer cancel()
	result,err:=browserbridge.RecoverSocketContext(ctx,recovery)
	if err!=nil{return exitError(stderr,err)}
	writeJSON(stdout,result)
	return 0
}
