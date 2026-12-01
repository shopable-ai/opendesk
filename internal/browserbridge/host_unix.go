//go:build darwin || linux

package browserbridge

import (
	"bufio"
	"crypto/subtle"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"opendesk/internal/browserai"
)

const (
	handshakeTimeout = 10*time.Second
	authTimeout = 3*time.Second
	nativeTimeout = 138*time.Second
	devTimeout = 15*time.Second
)

type pendingCall struct { answer chan []byte }
type pendingDev struct { epoch string; timer *time.Timer; owner *localClient; aggregateEpoch string; scopedID string; rawID string; method string; sourceParams Fields }
type localClient struct {
	socket *net.UnixConn
	writeMu sync.Mutex
	providerEpoch string
}
type Host struct {
	cfg Installation
	origin string
	input io.Reader
	output io.Writer
	mu sync.Mutex
	writeMu sync.Mutex
	listener *net.UnixListener
	socketInfo os.FileInfo
	connectionInfo os.FileInfo
	releaseConnection func()
	releaseSocketLifecycle func()
	ready bool
	extensionVersion string
	localDev bool
	localDevMulti bool
	localDevAccess bool
	localDevSource bool
	closed bool
	clients map[*localClient]bool
	pending map[string]*pendingCall
 pendingFences map[string]bool
	devPending map[string]*pendingDev
	provider *localClient
    modern map[*localClient]*modernProvider
    leases map[string]devLease
    aggregateEpoch string
    legacyQueries map[string]chan Fields
	// The bundled Go single-file provider is active only for explicit
	// user-owned grants. An external Node MCP provider takes precedence.
	internalEpoch string
	internalPending int
	internalIDs map[string]bool
	ai *browserai.Manager
	aiHTTPServer *http.Server
	aiPending int
	aiControlPending int
	managedServices bool
	managedProviders map[string]*managedProvider
	managedPending map[string]*pendingManaged
	managedStateMu sync.Mutex
	localFiles bool
	files *nativeFiles
	filesPending int
	localAgentEnabled bool
	localAgentRevoked atomic.Bool
	localAgentEpoch atomic.Uint64
	localAgentRevocationDrained bool
	localAgentRegrantID string
	localAgentRegrantWake chan struct{}
	localAgentWorkers sync.WaitGroup
	localAgentPending int
	localAgentStatusPending int
	localAgentInterruptPending int
	localAgentInterruptReviewPending int
	localAgentEvents chan localAgentPush
	localAgentStopChecks chan localAgentPush
	localAgentWorkspaceProbes chan struct{}
	localAgentSourceChecks map[string]*localAgentSourceCheck
	localAgentMu sync.Mutex
	localAgentDraining sync.WaitGroup
	localAgent map[[2]string]*localAgentRuntime
	done chan struct{}
	closeOnce sync.Once
}
func NewHost(cfg Installation,origin string,input io.Reader,output io.Writer) (*Host,error) {
	if cfg.Name!=HostName || !ExtensionIDValid(cfg.ExtensionID) ||
		!CredentialValid(cfg.ClientCredential) || !filepath.IsAbs(cfg.SocketPath) ||
		origin!="chrome-extension://"+cfg.ExtensionID+"/"{
		return nil,errors.New("E_EXTENSION_ID")
	}
	if input==nil || output==nil{return nil,ErrSchema}
	files,err:=newNativeFiles(cfg)
	if err!=nil{return nil,err}
	return &Host{cfg:cfg,origin:origin,input:input,output:output,clients:make(map[*localClient]bool),
		pending:make(map[string]*pendingCall),pendingFences:make(map[string]bool),devPending:make(map[string]*pendingDev),
		managedProviders:make(map[string]*managedProvider),managedPending:make(map[string]*pendingManaged),
		internalIDs:make(map[string]bool),modern:make(map[*localClient]*modernProvider),leases:make(map[string]devLease),legacyQueries:make(map[string]chan Fields),ai:browserai.NewManager(browserai.Options{}),files:files,done:make(chan struct{})},nil
}
func (h *Host) sendChrome(raw []byte) error {
	return h.sendChromeChecked(func() []byte { return raw })
}
func (h *Host) sendChromeChecked(frame func() []byte) error {
	h.writeMu.Lock();defer h.writeMu.Unlock()
	select{case <-h.done:return ErrClosed;default:}
	raw:=frame()
	if raw==nil{return nil}
	if err:=WriteFrame(h.output,raw);err!=nil{go h.Close();return err}
	return nil
}
func (h *Host) sendLocal(c *localClient,raw []byte) error {
	c.writeMu.Lock();defer c.writeMu.Unlock()
	if err:=c.socket.SetWriteDeadline(time.Now().Add(4*time.Second));err!=nil{return err}
	return WriteLine(c.socket,raw)
}
func (h *Host) localError(c *localClient,id,code,outcome string) {
	if err:=h.sendLocal(c,ErrorResponse(id,code,outcome));err!=nil{c.socket.Close()}
}
func (h *Host) devError(id,epoch,code string) {
	_ = h.sendChrome(MustEncode(map[string]any{"v":1,"kind":"dev.response","requestId":id,"providerEpoch":epoch,
		"error":map[string]string{"code":code,"message":code}}))
}
func (h *Host) providerState() {
	h.mu.Lock()
	connected:=h.ready && (h.provider!=nil || h.internalEpoch!="" || len(h.modern)>0)
    epoch:=""
    if len(h.modern)>0 { epoch=h.aggregateEpoch
    } else if h.provider!=nil{epoch=h.provider.providerEpoch
    } else if h.internalEpoch!=""{epoch=h.internalEpoch}
	h.mu.Unlock()
	var current any
	if connected{current=epoch}
	_ = h.sendChrome(MustEncode(map[string]any{"v":1,"kind":"dev.state","connected":connected,"providerEpoch":current}))
}
// Close never removes a socket created by another process after ours was bound.
func (h *Host) Close() {
	h.closeOnce.Do(func(){
		h.mu.Lock()
		h.closed=true
		close(h.done)
		listener:=h.listener
		clients:=make([]*localClient,0,len(h.clients))
		for client:=range h.clients{clients=append(clients,client)}
		for _,p:=range h.devPending{p.timer.Stop()}
		for _,p:=range h.managedPending{p.timer.Stop()}
		h.managedPending=make(map[string]*pendingManaged)
		h.managedProviders=make(map[string]*managedProvider)
		ai:=h.ai
		aiHTTP:=h.aiHTTPServer
		files:=h.files
		h.mu.Unlock()
		h.closeLocalAgent()
		if aiHTTP!=nil{_ = aiHTTP.Close()}
		if files!=nil{files.Close()}
		if ai!=nil{ai.Close()}
		if listener!=nil{_ = listener.Close()}
		for _,c:=range clients{_ = c.socket.Close()}
		if closer,ok:=h.input.(io.Closer);ok{_ = closer.Close()}
		if h.socketInfo!=nil{
			now,err:=os.Lstat(h.cfg.SocketPath)
			if err==nil && now.Mode()&os.ModeSocket!=0 && os.SameFile(now,h.socketInfo){
				_ = os.Remove(h.cfg.SocketPath)
			}
		}
		if h.releaseSocketLifecycle!=nil { h.releaseSocketLifecycle() }
		h.retireConnection()
		if h.releaseConnection!=nil { h.releaseConnection() }
	})
}
func (h *Host) startSocket() error {
	// Keep host creation and Close in the same mutex-protected lifecycle
	// transaction. A SIGTERM arriving before ListenUnix must never let Run
	// recreate a Socket AFTER Close has already completed.
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed{return ErrClosed}
	if err:=requireDir(filepath.Dir(h.cfg.SocketPath));err!=nil{return err}
	if h.cfg.SocketPath!=filepath.Join(h.cfg.InstallRoot,"agent.sock"){return errors.New("E_SOCKET_INVALID")}
	release,err:=lockSocketLifecycle(h.cfg.InstallRoot)
 if err!=nil{return err}
 h.releaseSocketLifecycle=release
	if _,err:=os.Lstat(h.cfg.SocketPath);err==nil{return errors.New("E_SOCKET_IN_USE")}else if !os.IsNotExist(err){return err}
	listener,err:=net.ListenUnix("unix",&net.UnixAddr{Name:h.cfg.SocketPath,Net:"unix"})
	if err!=nil{return err}
	listener.SetUnlinkOnClose(false)
	// Register the exact inode as soon as it is available. On all subsequent
	// failure paths, Run's deferred Close can release only this owned Socket.
	stat,err:=os.Lstat(h.cfg.SocketPath)
	if err!=nil{_ = listener.Close();return err}
	h.socketInfo=stat
	h.listener=listener
	if stat.Mode()&os.ModeSocket==0 || !userOwned(stat){
		return errors.New("E_SOCKET_INVALID")
	}
	if err=os.Chmod(h.cfg.SocketPath,0600);err!=nil{return err}
	now,err:=os.Lstat(h.cfg.SocketPath)
	if err!=nil{return err}
	if now.Mode()&os.ModeSocket==0 || !os.SameFile(now,stat) ||
		now.Mode().Perm()!=0600 || !userOwned(now) {
		return errors.New("E_SOCKET_INVALID")
	}
	go h.accept()
	return nil
}
func (h *Host) accept() {
	for {
		conn,err:=h.listener.AcceptUnix()
		if err!=nil{select{case <-h.done:return;default:go h.Close();return}}
		h.mu.Lock()
		if h.closed || len(h.clients)>=MaxClients{h.mu.Unlock();conn.Close();continue}
		item:=&localClient{socket:conn}
		h.clients[item]=true
		h.mu.Unlock()
		go h.serveLocal(item)
	}
}
func (h *Host) releaseProvider(c *localClient) {
	h.mu.Lock()
	if h.provider!=c{h.mu.Unlock();return}
	epoch:=c.providerEpoch
	h.provider=nil
    if len(h.modern)>0{h.rotateAggregateLocked()}
	var ids []string
	for id,p:=range h.devPending{
		if p.epoch==epoch{p.timer.Stop();delete(h.devPending,id);ids=append(ids,id)}
	}
	h.mu.Unlock()
	for _,id:=range ids{h.devError(id,epoch,"E_DEV_DISCONNECTED")}
	h.providerState()
}
func (h *Host) serveLocal(c *localClient) {
	defer func(){
		h.releaseProvider(c)
        h.releaseModernProvider(c)
        h.releaseDevLease(c)
		h.mu.Lock();delete(h.clients,c);h.mu.Unlock()
		c.socket.Close()
	}()
	_ = c.socket.SetReadDeadline(time.Now().Add(authTimeout))
	reader:=bufio.NewReaderSize(c.socket,MaxBytes+2)
	authBytes,err:=ReadLine(reader)
	if err!=nil{return}
	if h.serveFilesMCPAuth(c, authBytes, reader) { return }
	auth,_:=Decode(authBytes)
	if h.cfg.ConnectionID!="" && h.verifyInstallation()!=nil{return}
	if Int(auth,"v")!=1 || String(auth,"kind")!="auth" ||
		!CredentialValid(String(auth,"credential")) ||
		subtle.ConstantTimeCompare([]byte(String(auth,"credential")),[]byte(h.cfg.ClientCredential))!=1{
		return
	}
	h.mu.Lock();ready:=h.ready;extensionVersion:=h.extensionVersion;dev:=h.localDev;multi:=h.localDevMulti;devAccess:=h.localDevAccess;devSource:=h.localDevSource;filesReady:=h.localFiles;servicesReady:=h.managedServices
	agentVersion := 0
	if h.cfg.ConnectionID != "" && h.localAgentEnabled && !h.closed && !h.localAgentRevoked.Load() {
		agentVersion = localAgentVersion
	}
	h.mu.Unlock()
	if err=h.sendLocal(c,MustEncode(map[string]any{
		"v":1,"kind":"authenticated","browserReady":ready,
		"connectionId":h.cfg.ConnectionID,"extensionId":h.cfg.ExtensionID,"extensionVersion":extensionVersion,
		"managedServicesVersion":func()int{if servicesReady{return ManagedServicesVersion};return 0}(),
		"localDevVersion":func()int{if dev{return 1};return 0}(),
        "localDevMultiVersion":func()int{if multi{return 1};return 0}(),
        "localDevAccessVersion":func()int{if devAccess{return 1};return 0}(),
        "localDevSourceVersion":func()int{if devSource{return LocalDevSourceVersion};return 0}(),
        "localFilesVersion":func()int{if filesReady{return FilesVersion};return 0}(),
		"desktopWorkspaceStatusVersion":desktopWorkspaceStatusVersion,
		"localAgentVersion": agentVersion,
	}));err!=nil{return}
	_ = c.socket.SetReadDeadline(time.Now().Add(10*time.Second))
	payload,err:=ReadLine(reader)
	if err!=nil{return}
	f,err:=Decode(payload);if err!=nil{return}
	if h.cfg.ConnectionID!="" { if err:=h.verifyInstallation();err!=nil{return} }
	if Int(f,"v")!=1{return}
	if String(f,"kind")==desktopWorkspacesList {h.serveDesktopWorkspaces(c,payload);return}
	if String(f, "kind") == workspaceChanged {
		h.serveWorkspaceChanged(c, payload)
		return
	}
	if String(f,"kind")=="files-mcp.grant" || String(f,"kind")=="files-mcp.revoke" {h.serveFilesMCPControl(c,payload,reader);return}
	if String(f,"kind")=="services.register" {h.serveManagedProvider(c,payload,reader);return}
	if String(f,"kind")=="project.changed" {
		// Internal, credential-authenticated local grant refresh. A file
		// change is NEVER a Browser run request or an extra execution API.
		listed,err:=projectListFor(h.cfg)
		if err!=nil {
			_ = h.sendLocal(c,MustEncode(map[string]any{"v":1,"kind":"project.changed",
				"ok":false,"error":map[string]string{"code":"E_DEV_AUTH"}}))
			return
		}
		rows,_:=listed["projects"].([]map[string]any)
		epoch:=""
		if len(rows)>0 {
			epoch,err=NewID()
			if err!=nil{return}
		}
		h.mu.Lock()
		if !h.closed && h.ready && h.localDev {
			// Rotate the builtin source epoch on every authorized change.
			// A pending old-epoch read cannot become a new grant.
			h.internalEpoch=epoch
			ready=true
		}else{ready=false}
		h.mu.Unlock()
		if !ready{return}
		if err=h.sendLocal(c,MustEncode(map[string]any{"v":1,"kind":"project.changed",
			"ok":true}));err!=nil{return}
		h.providerState()
		return
	}
    if String(f,"kind")=="dev.attach"{
        // This local authorization message rejects duplicate keys and nulls
        // before the handler validates its exact field allowlist.
        strict,decodeErr:=decodeDevAttach(payload)
        if decodeErr!=nil {
            _=h.sendLocal(c,MustEncode(map[string]any{"v":1,"kind":"dev.rejected",
                "error":map[string]string{"code":"E_SCHEMA"}}))
            return
        }
        h.serveDevAttach(c, strict, reader)
        return
    }
    if String(f,"kind")=="provider.register" && Int(f,"catalogVersion")==2{
        h.serveModernProvider(c, f, reader)
        return
    }
    if String(f,"kind")=="provider.register"{
		h.mu.Lock()
		ready=h.ready;dev=h.localDev
		conflict:=h.provider!=nil
		if ready && dev && !conflict && RequestIDValid(String(f,"providerId")){
			c.providerEpoch,_=NewID()
			h.provider=c
            if len(h.modern)>0{h.rotateAggregateLocked()}
		}
		h.mu.Unlock()
		if c.providerEpoch==""{
			if conflict{_ = h.sendLocal(c,MustEncode(map[string]any{"v":1,"kind":"provider.rejected",
				"error":map[string]any{"code":"E_DEV_PROVIDER_CONFLICT","message":"Another local provider owns the connection"}}))}
			return
		}
		if err=h.sendLocal(c,MustEncode(map[string]any{"v":1,"kind":"provider.registered",
			"providerId":String(f,"providerId"),"providerEpoch":c.providerEpoch}));err!=nil{return}
		h.providerState()
		_ = c.socket.SetReadDeadline(time.Time{})
		for {
			raw,err:=ReadLine(reader)
			if err!=nil{return}
			reply,err:=Decode(raw);if err!=nil{return}
			if Int(reply,"v")!=1 || String(reply,"providerEpoch")!=c.providerEpoch{return}
			switch String(reply,"kind"){
			case "provider.changed":
				h.providerState()
			case "dev.response":
                if !h.deliverDevReply(c,reply,raw) { return }
			default:return
			}
		}
	}
	if err=ValidateRequest(f);err!=nil{return}
	id:=String(f,"requestId")
	h.mu.Lock()
	if !h.ready{h.mu.Unlock();h.localError(c,id,"E_NATIVE_NOT_READY","NOT_DISPATCHED");return}
	if len(h.pending)+len(h.devPending)+h.internalPending>=MaxInflight{h.mu.Unlock();h.localError(c,id,"E_LIMIT","NOT_DISPATCHED");return}
	if _,exists:=h.pending[id];exists || h.pendingFences[id]{h.mu.Unlock();h.localError(c,id,"E_REQUEST_CONFLICT","NOT_DISPATCHED");return}
	if len(h.pendingFences)>=1024{h.mu.Unlock();h.localError(c,id,"E_LIMIT","NOT_DISPATCHED");return}
 entry:=&pendingCall{answer:make(chan []byte,1)}
	h.pending[id]=entry
	h.mu.Unlock()
	// Pending IDs remain fenced even if the caller closes its socket.
	if err=h.sendChrome(payload);err!=nil{
		h.mu.Lock();delete(h.pending,id);h.mu.Unlock()
		h.localError(c,id,"E_EFFECT_UNKNOWN","OUTCOME_UNKNOWN")
		return
	}
	select{
	case answer:=<-entry.answer:
		_ = h.sendLocal(c,answer)
	case <-time.After(nativeTimeout):
		// Fences are separate from active capacity, so request.get/run.stop
  // remain available after lost ACKs. The bounded fence set never replays IDs.
  h.mu.Lock()
  if h.pending[id]==entry {delete(h.pending,id);h.pendingFences[id]=true}
  h.mu.Unlock()
		h.localError(c,id,"E_EFFECT_UNKNOWN","OUTCOME_UNKNOWN")
	case <-h.done:
		h.localError(c,id,"E_EFFECT_UNKNOWN","OUTCOME_UNKNOWN")
	}
}
func (h *Host) handleChrome(raw []byte) error {
	if h.cfg.ConnectionID!="" {if err:=h.verifyInstallation();err!=nil{return err}}
	f,err:=Decode(raw);if err!=nil{return err}
	h.mu.Lock();ready:=h.ready;h.mu.Unlock()
	if !ready {
		if Int(f,"v")!=1 || String(f,"kind")!="welcome" ||
			String(f,"extensionId")!=h.cfg.ExtensionID ||
			String(f,"extensionVersion")==""{return errors.New("E_NATIVE_HANDSHAKE")}
		if Int(f,"localAgentVersion")==localAgentVersion && decodeFilesObject(raw,&f)!=nil {
			return errors.New("E_NATIVE_HANDSHAKE")
		}
		h.mu.Lock();h.ready=true;h.extensionVersion=String(f,"extensionVersion");h.managedServices=Int(f,"managedServicesVersion")==ManagedServicesVersion;h.localDev=Int(f,"localDevVersion")==1;h.localDevMulti=Int(f,"localDevMultiVersion")==1;h.localDevAccess=Int(f,"localDevAccessVersion")==1;h.localDevSource=Int(f,"localDevSourceVersion")==LocalDevSourceVersion;h.localFiles=Int(f,"localFilesVersion")==FilesVersion
		if h.cfg.ConnectionID != "" && Int(f,"localAgentVersion")==localAgentVersion && !h.closed {
			h.localAgentEnabled = true
			h.localAgentEvents = make(chan localAgentPush, localAgentEventLimit)
			h.localAgentStopChecks = make(chan localAgentPush, localAgentInterruptLimit)
			h.localAgentRegrantWake = make(chan struct{}, 1)
			h.localAgentWorkspaceProbes = make(chan struct{}, localAgentWorkspaceProbeLimit)
			h.localAgentSourceChecks = make(map[string]*localAgentSourceCheck)
			h.localAgent = make(map[[2]string]*localAgentRuntime)
			go h.watchLocalAgent()
			go h.forwardLocalAgentEvents()
		}
		h.mu.Unlock()
		// The built-in Go provider never touches the disk before the browser
		// has authorized Native and completed the exact welcome handshake.
		// With no user file grants, keep Node's original disconnected state.
		if Int(f,"localDevVersion")==1 {
			if listed,err:=projectListFor(h.cfg);err==nil {
				if rows,ok:=listed["projects"].([]map[string]any);ok&&len(rows)>0{
					epoch,_:=NewID()
					h.mu.Lock();h.internalEpoch=epoch;h.mu.Unlock()
					h.providerState()
				}
			}
		}
		if Int(f,"localFilesVersion")==FilesVersion{return h.sendChrome(MustEncode(h.files.state()))}
		return nil
	}
	if Int(f,"v")!=1{return ErrSchema}
	switch String(f,"kind"){
	case "services.request":
		return h.handleManagedRequest(raw)
	case "files.request":
		return h.handleFiles(raw)
	case "ai.request":
		return h.handleAI(raw)
	case "local-agent.request", "local-agent.inspect":
		return h.handleLocalAgent(raw, f)
	case "local-agent.source-proof":
		return h.handleLocalAgentSourceProof(raw)
	case "local-agent.revoke":
		return h.handleLocalAgentRevocation(raw)
	case "local-agent.regrant":
		return h.handleLocalAgentRegrant(raw)
	case "response":
		if err=ValidateResponse(f);err!=nil{return err}
		id:=String(f,"requestId")
		h.mu.Lock();entry:=h.pending[id];delete(h.pending,id);delete(h.pendingFences,id);h.mu.Unlock()
		if entry!=nil{select{case entry.answer<-raw:default:}}
		return nil
	case "dev.request":
		if err=ValidateDevRequestRaw(raw);err!=nil{return err}
        h.mu.Lock();modern:=len(h.modern)>0;h.mu.Unlock()
        if modern{return h.handleModernDevRequest(f)}
		id:=String(f,"requestId");epoch:=String(f,"providerEpoch")
		params,_:=Decode(f["params"])
		bindingId:=String(params,"bindingId")
		h.mu.Lock()
		provider:=h.provider
		sourceMethod:=String(f,"method")=="project.source.read"||String(f,"method")=="project.source.validate"
		if sourceMethod&&(provider==nil||!h.localDevSource){
			h.mu.Unlock();h.devError(id,epoch,"E_NATIVE_UPDATE_REQUIRED");return nil
		}
		if provider==nil&&h.internalEpoch!=""&&epoch==h.internalEpoch {
			if h.internalPending>=4||len(h.pending)+len(h.devPending)+h.internalPending>=MaxInflight||
				h.internalIDs[id] {
				h.mu.Unlock();h.devError(id,epoch,"E_LIMIT");return nil
			}
			h.internalPending++;h.internalIDs[id]=true
			h.mu.Unlock()
			go h.serveInternalProject(id,epoch,String(f,"method"),bindingId)
			return nil
		}
		if provider==nil || provider.providerEpoch!=epoch{
			h.mu.Unlock();h.devError(id,epoch,"E_DEV_DISCONNECTED");return nil
		}
		if len(h.devPending)>=4 || len(h.pending)+len(h.devPending)+h.internalPending>=MaxInflight{
			h.mu.Unlock();h.devError(id,epoch,"E_LIMIT");return nil
		}
		if _,exists:=h.devPending[id];exists{
			h.mu.Unlock();h.devError(id,epoch,"E_LIMIT");return nil
		}
		entry:=&pendingDev{epoch:epoch,owner:provider,method:String(f,"method")}
		if sourceMethod{entry.rawID=bindingId;entry.sourceParams=params}
		entry.timer=time.AfterFunc(devTimeout,func(){
			h.mu.Lock();current:=h.devPending[id]
			if current==entry{delete(h.devPending,id)}
			h.mu.Unlock()
			if current==entry{h.devError(id,epoch,"E_DEV_TIMEOUT")}
		})
		h.devPending[id]=entry
		h.mu.Unlock()
		if err=h.sendLocal(provider,raw);err!=nil{provider.socket.Close()}
		return nil
	default:return ErrSchema
	}
}
// serveInternalProject is the bounded, Node-free, READ-ONLY alternative to
// an external local-dev Provider. Only a file explicitly granted to OpenDesk
// can be resolved. Browser's original website/RunHost/Controller authorization
// remains mandatory for all eventual execution.
func (h *Host) serveInternalProject(id,epoch,method,bindingId string) {
	var result map[string]any
	var err error
	switch method{
	case "projects.list":result,err=projectListFor(h.cfg)
	case "project.resolve":result,err=resolveProjectFor(h.cfg,bindingId)
	default:err=ErrSchema
	}
	h.mu.Lock()
	delete(h.internalIDs,id)
	if h.internalPending>0{h.internalPending--}
	live:=!h.closed&&h.ready&&h.provider==nil&&h.internalEpoch==epoch
	h.mu.Unlock()
	// A Node Provider may replace the Go source epoch while a file is read.
	// Never deliver stale source after a provider/owner change.
	if !live{return}
	response:=map[string]any{"v":1,"kind":"dev.response",
		"requestId":id,"providerEpoch":epoch}
	if err!=nil{
		code:=err.Error()
		if len(code)<2||code[:2]!="E_"{code="E_DEV_SOURCE"}
		response["error"]=map[string]string{"code":code,"message":code}
	}else{response["result"]=result}
	data,encodeErr:=Encode(response)
	if encodeErr!=nil{
		data=MustEncode(map[string]any{"v":1,"kind":"dev.response",
			"requestId":id,"providerEpoch":epoch,
			"error":map[string]string{"code":"E_LIMIT","message":"E_LIMIT"}})
	}
	_ = h.sendChrome(data)
}
// Run is entered only from the explicit Chrome-launched browser native-host
// command. No Desktop, MCP, Scheduler, HTTP or script initialization occurs here.
//
// A blocked os.Stdin read may not be interruptible by Close on some platforms.
// The reader therefore owns frame processing in one bounded goroutine while
// Run itself listens for the Host's closed signal. When SIGTERM/Chrome EOF
// closes the Host, Run can reliably terminate without leaking the Socket.
func (h *Host) Run() error {
	if h.cfg.Provider!="opendesk" {return errors.New("E_MIGRATION_REQUIRED")}
	defer h.Close()
	if err:=h.startSocket();err!=nil{return err}
	go h.watchConnectionAuthorization()
	if err:=h.startAIHTTP();err!=nil{return err}
	hello:=map[string]any{"v":1,"kind":"hello","managedServicesVersion":ManagedServicesVersion,"workflowAiVersion":1,"localFilesVersion":FilesVersion,"localDevMultiVersion":1,"localDevAccessVersion":1,"localDevSourceVersion":LocalDevSourceVersion}
	if h.cfg.ConnectionID != "" {
		hello["connectionId"]=h.cfg.ConnectionID
		hello["localAgentVersion"]=localAgentVersion
		hello["localAgentRegrantVersion"]=1
		hello["localAgentInspectionVersion"]=1
	}
	if err:=h.sendChrome(MustEncode(hello));err!=nil{return err}
	timer:=time.AfterFunc(handshakeTimeout,func(){
		h.mu.Lock();ready:=h.ready;h.mu.Unlock()
		if !ready{h.Close()}
	})
	defer timer.Stop()
	readerResult:=make(chan error,1)
	go func(){
		for {
			raw,err:=ReadFrame(h.input)
			if err!=nil {
				if errors.Is(err,io.EOF) || errors.Is(err,io.ErrClosedPipe) {
					readerResult<-nil
				}else {
					select {
					case <-h.done:readerResult<-nil
					default:readerResult<-fmt.Errorf("E_NATIVE_PROTOCOL: %w",err)
					}
				}
				return
			}
			if err=h.handleChrome(raw);err!=nil{
				readerResult<-err
				return
			}
		}
	}()
	select {
	case err:=<-readerResult:return err
	case <-h.done:
		// Closing the Native Port must release the CLI process even if a
		// platform leaves a read on stdin blocked until process exit.
		return nil
	}
}
