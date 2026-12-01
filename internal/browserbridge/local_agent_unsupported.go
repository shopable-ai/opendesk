//go:build !darwin && !linux

package browserbridge

func LocalAgentAuthorize(string, string, string, string, []byte, bool) (map[string]any, error) {
	return nil, errPlatform
}
func LocalAgentRevoke(string, string, string) (map[string]any, error) { return nil, errPlatform }
