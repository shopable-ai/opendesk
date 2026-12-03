# CPace Go 1.23 compatibility

This local module contains the unchanged Go source and tests from
mendsec/cpace v0.1.0 (836a13c444ce916f037f280765c6b0e721cc5092),
which implement draft-irtf-cfrg-cpace-21 Ristretto255/SHA-512. Upstream declares
Go 1.26, github.com/gtank/ristretto255 v0.2.0 and filippo.io/edwards25519 v1.2.0
(the latter declares Go 1.24.0). The receiver requires Go 1.23. The local
module retains the same Ristretto255 dependency and selects the compatible
edwards25519 v1.1.1. Vendoring the tagged implementation makes that module
metadata change reproducible without changing the CPace source or vectors.
Upstream reports that its CPace implementation has had no independent audit.

From the receiver module, run the upstream vectors with

    GOTOOLCHAIN=local go test github.com/mendsec/cpace

From this module, run them with

    GOTOOLCHAIN=local go test ./...
