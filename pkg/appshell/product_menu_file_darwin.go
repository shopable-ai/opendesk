package appshell

import "golang.org/x/sys/unix"

// A replaced symlink or FIFO must neither be followed nor stall startup.
const productMenuReadFlags = unix.O_NOFOLLOW | unix.O_NONBLOCK
