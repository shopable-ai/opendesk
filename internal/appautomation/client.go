package appautomation

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Client uses the current OS user's HOME for discovery and grant isolation.
type Client struct{}

func NewClient() *Client { return &Client{} }

func (c *Client) List(ctx context.Context) ([]Instance, error) {
	instances := []Instance{}
	p, err := homePaths()
	if err != nil {
		return nil, err
	}
	if err := privateDir(p.runtime, false); os.IsNotExist(err) {
		return instances, nil
	} else if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(p.runtime)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		ref := strings.TrimSuffix(entry.Name(), ".json")
		id, err := p.lookup(ref)
		if err != nil {
			continue
		}
		probe, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
		reply, err := p.exchange(probe, ref, request{Target: id})
		cancel()
		if err == nil && reply.Instance != nil && reply.Instance.Identity == id && reply.Instance.Ref == ref {
			if validInstanceOperations(reply.Instance.Operations) {
				instances = append(instances, *reply.Instance)
			}
		}
	}
	sort.Slice(instances, func(i, j int) bool {
		if instances[i].PackagePath != instances[j].PackagePath {
			return instances[i].PackagePath < instances[j].PackagePath
		}
		return instances[i].Ref < instances[j].Ref
	})
	return instances, ctx.Err()
}

func validInstanceOperations(ops []Operation) bool {
	for _, op := range ops {
		if ValidateOperationMetadata(op) != nil {
			return false
		}
	}
	return true
}

// Call requires an expected package path for operations registered with
// config.write. Read operations also check the path when one is supplied.
func (c *Client) Call(ctx context.Context, ref, expectedPackagePath, operation, credentialFile string, input json.RawMessage) (json.RawMessage, error) {
	return c.call(ctx, ref, expectedPackagePath, operation, input, func(id Identity) (credential, error) {
		return readCredentialFileForTarget(credentialFile, id)
	})
}

// CallWithCredentialDir resolves an isolated per-app credential file bound to
// the target instance's (packageId, libraryPath) inside credentialDir.
func (c *Client) CallWithCredentialDir(ctx context.Context, ref, expectedPackagePath, operation, credentialDir string, input json.RawMessage) (json.RawMessage, error) {
	return c.call(ctx, ref, expectedPackagePath, operation, input, func(id Identity) (credential, error) {
		return resolveCredentialDirForTarget(credentialDir, id)
	})
}

func (c *Client) call(ctx context.Context, ref, expectedPackagePath, operation string, input json.RawMessage, loadCred func(Identity) (credential, error)) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	if err := ValidateOperationJSON(input); err != nil {
		return nil, err
	}
	if !namePattern.MatchString(operation) {
		return nil, failure("INVALID_ARGUMENT", "invalid operation name")
	}
	p, id, err := resolveTarget(ref)
	if err != nil {
		return nil, err
	}
	if expectedPackagePath != "" {
		if err := ConfirmPackagePath(Instance{Identity: id}, expectedPackagePath); err != nil {
			return nil, err
		}
		expectedPackagePath = id.PackagePath
	}
	// Resolve the advertised version for this exact instance. A restart can never
	// change the identity or operation contract for an existing reference.
	reply, err := p.exchange(ctx, ref, request{Target: id})
	if err != nil {
		return nil, err
	}
	if reply.Instance == nil || reply.Instance.Identity != id || reply.Instance.Ref != ref {
		return nil, failure("TARGET_MISMATCH", "instance identity changed")
	}
	for _, op := range reply.Instance.Operations {
		if op.Name == operation {
			if err := ValidateOperationMetadata(op); err != nil {
				return nil, failure("INVALID_RESPONSE", "instance returned invalid operation metadata")
			}
			if expectedPackagePath == "" && hasScope(op.Scopes, ScopeConfigWrite) {
				return nil, ConfirmPackagePath(*reply.Instance, expectedPackagePath)
			}
			cred, err := loadCred(id)
			if err != nil {
				return nil, err
			}
			reply, err := p.exchange(ctx, ref, request{
				Target: id, ExpectedPackagePath: expectedPackagePath, Operation: operation, Version: op.Version, Input: input, Credential: &cred,
			})
			if err != nil {
				return nil, err
			}
			if ValidateOperationJSON(reply.Result) != nil {
				return nil, failure("INVALID_OUTPUT", "invalid operation result")
			}
			return reply.Result, nil
		}
	}
	return nil, failure("UNKNOWN_OPERATION", "operation is not registered on this instance")
}

func (c *Client) Grant(ctx context.Context, ref, expectedPackagePath, clientID, credentialFile string, scopes []Scope) (Grant, error) {
	if !validScopes(scopes) {
		return Grant{}, failure("INVALID_ARGUMENT", "invalid grant scopes")
	}
	dest, err := filepath.Abs(credentialFile)
	if err != nil || credentialFile == "" {
		return Grant{}, failure("INVALID_ARGUMENT", "a credential destination is required")
	}
	reply, err := c.control(ctx, ref, control{Action: "grant", ExpectedPackagePath: expectedPackagePath, ClientID: clientID, CredentialFile: dest, Scopes: scopes})
	if err != nil {
		return Grant{}, err
	}
	if reply.Grant == nil {
		return Grant{}, failure("INVALID_RESPONSE", "host returned no grant")
	}
	return *reply.Grant, nil
}

func (c *Client) Revoke(ctx context.Context, ref, expectedPackagePath, clientID string) error {
	_, err := c.control(ctx, ref, control{Action: "revoke", ExpectedPackagePath: expectedPackagePath, ClientID: clientID})
	return err
}

func ConfirmPackagePath(instance Instance, expected string) error {
	if expected == "" {
		return failure("TARGET_MISMATCH", "an explicit expected package path is required")
	}
	expected, err := filepath.Abs(expected)
	if err != nil {
		return failure("TARGET_MISMATCH", "could not resolve expected package path")
	}
	expected, err = filepath.EvalSymlinks(expected)
	if err != nil || expected != instance.PackagePath {
		return failure("TARGET_MISMATCH", "the resident instance has a different package path")
	}
	return nil
}

func (c *Client) control(ctx context.Context, ref string, command control) (response, error) {
	if !namePattern.MatchString(command.ClientID) {
		return response{}, failure("INVALID_ARGUMENT", "invalid client ID")
	}
	p, id, err := resolveTarget(ref)
	if err != nil {
		return response{}, err
	}
	if err := ConfirmPackagePath(Instance{Identity: id}, command.ExpectedPackagePath); err != nil {
		return response{}, err
	}
	command.ExpectedPackagePath = id.PackagePath
	return p.exchange(ctx, ref, request{Target: id, Control: &command})
}

func resolveTarget(ref string) (paths, Identity, error) {
	p, err := homePaths()
	if err != nil {
		return p, Identity{}, err
	}
	if err := privateDir(p.runtime, false); os.IsNotExist(err) {
		return p, Identity{}, staleInstance()
	} else if err != nil {
		return p, Identity{}, err
	}
	id, err := p.lookup(ref)
	return p, id, err
}

func staleInstance() error {
	return failure("INSTANCE_NOT_FOUND", "the specified instance is no longer ready")
}

func (p paths) lookup(ref string) (Identity, error) {
	if !refPattern.MatchString(ref) {
		return Identity{}, failure("INVALID_ARGUMENT", "invalid instance reference")
	}
	data, err := readPrivate(p.record(ref), 32<<10)
	var id Identity
	if err != nil || decodeStrict(data, &id) != nil || id.Generation != ref || id.PID <= 0 {
		return Identity{}, staleInstance()
	}
	started, err := processStart(id.PID)
	if err != nil || started != id.ProcessStart {
		return Identity{}, staleInstance()
	}
	return id, nil
}

func (p paths) record(ref string) string { return filepath.Join(p.runtime, ref+".json") }
func (p paths) socket(ref string) string { return filepath.Join(p.runtime, ref+".sock") }

func (p paths) exchange(ctx context.Context, ref string, req request) (response, error) {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	path := p.socket(ref)
	info, err := os.Lstat(path)
	if err != nil || info.Mode()&os.ModeSocket == 0 || info.Mode().Perm() != 0600 || !ownedByUser(info) {
		return response{}, staleInstance()
	}
	raw, err := (&net.Dialer{}).DialContext(ctx, "unix", path)
	if err != nil {
		return response{}, transportError(ctx, err)
	}
	conn := raw.(*net.UnixConn)
	defer conn.Close()
	if !localPeer(conn, req.Target.PID) {
		return response{}, failure("TARGET_MISMATCH", "automation socket peer differs from the resident instance")
	}
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	_ = conn.SetDeadline(deadline)
	req.Protocol = protocolVersion
	if err := writeFrame(conn, req); err != nil {
		return response{}, transportError(ctx, err)
	}
	var reply response
	if err := readFrame(conn, &reply); err != nil {
		return response{}, transportError(ctx, err)
	}
	if reply.Protocol != protocolVersion {
		return response{}, failure("INVALID_RESPONSE", "unexpected automation protocol version")
	}
	if reply.Error != nil {
		return response{}, reply.Error
	}
	return reply, nil
}

func transportError(ctx context.Context, err error) error {
	if err := ctx.Err(); err != nil {
		wire := publicError(err)
		wire.cause = err
		return wire
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return failure("TIMEOUT", "automation request timed out")
	}
	return failure("UNAVAILABLE", "automation connection failed")
}
