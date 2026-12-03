package pairingcode

import (
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"errors"

	"github.com/mendsec/cpace"
)

const (
	StartPath  = "/v1/pairing/start"
	FinishPath = "/v1/pairing/finish"
	SenderAD   = "sender"
	ReceiverAD = "receiver"
	StartSize  = 1 + 1 + 32 + 1 + len(SenderAD)
	ReplySize  = 1 + 1 + 32 + 1 + len(ReceiverAD) + 1 + 64
	FinishSize = 1 + 1 + 64
)

type Start struct {
	Version int    `json:"version"`
	Sender  string `json:"senderId"`
	Target  string `json:"targetDeviceId"`
	Name    string `json:"senderName"`
	Nonce   string `json:"nonce"`
	Message string `json:"message"`
}

type Started struct {
	Version int    `json:"version"`
	Attempt string `json:"attemptId"`
	Message string `json:"message"`
}

type Finish struct {
	Version int    `json:"version"`
	Attempt string `json:"attemptId"`
	Message string `json:"message"`
	Token   string `json:"clientToken"`
}

type Credentials struct {
	Version int      `json:"version"`
	State   string   `json:"state"`
	Sender  string   `json:"senderId"`
	Target  string   `json:"targetDeviceId"`
	Epoch   string   `json:"pairingEpoch"`
	Scopes  []string `json:"scopes"`
}

func Encode(data []byte) string { return base64.RawURLEncoding.EncodeToString(data) }

func Decode(text string, size int) ([]byte, bool) {
	if len(text) != base64.RawURLEncoding.EncodedLen(size) {
		return nil, false
	}
	data, err := base64.RawURLEncoding.Strict().DecodeString(text)
	return data, err == nil && len(data) == size
}

func ValidCode(code string) bool {
	if len(code) != 6 {
		return false
	}
	for _, digit := range code {
		if digit < '0' || digit > '9' {
			return false
		}
	}
	return true
}

func SPKI(cert *x509.Certificate) string {
	pin := sha256.Sum256(cert.RawSubjectPublicKeyInfo)
	return hex.EncodeToString(pin[:])
}

func Channel(state *tls.ConnectionState, nonce []byte) ([]byte, error) {
	if state == nil || state.Version != tls.VersionTLS13 || !state.HandshakeComplete || len(nonce) != 32 {
		return nil, errors.New("pairing requires a TLS 1.3 handshake and a 32-byte nonce")
	}
	return state.ExportKeyingMaterial("EXPORTER-Voice-Input-Pairing-v1", nonce, 32)
}

func Config(code string, start Start, pin string, channel []byte, role string) (cpace.Config, error) {
	spki, err := hex.DecodeString(pin)
	if err != nil || len(spki) != sha256.Size || len(start.Sender) != 36 || len(start.Target) != 36 {
		return cpace.Config{}, errors.New("invalid pairing identity")
	}
	// After the domain separator, UUIDs are lower-case ASCII (36 bytes each),
	// followed by the raw SPKI digest (32 bytes) and the UTF-8 sender name.
	ci := []byte("Voice Input Pairing v1\x00" + start.Sender + start.Target)
	ci = append(ci, spki...)
	ci = append(ci, start.Name...)
	return cpace.Config{PRS: []byte(code), CI: ci, SID: channel, AD: []byte(role)}, nil
}
