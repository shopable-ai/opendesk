# External references

This directory contains provenance manifests only. External source trees and
captures are local, disposable caches under `.runtime/cache/external/` and are
not part of the OpenDesk repository.

Each manifest records the source URL, pinned revision, capture date, license
status, and local cache location. Do not commit a nested `.git` directory,
build output, or unreviewed third-party assets here.

Current decision-linked provenance sets:

- [Automation ecosystem R1](automation-ecosystem-r1.json): eight pinned candidates and
  one mobile scope exclusion; decisions and evidence limits live in the
  [desktop ecosystem decision](../desktop-automation/2026-11-30-ecosystem-evolution-r1.md).
  `cachePopulated: false` records a cache destination only, not a retained source capture.
