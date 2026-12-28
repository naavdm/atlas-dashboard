#!/usr/bin/python3
"""Exec the desktop queue protocol with an inherited, irreversible socket block.

This narrows this process and its descendants only. It changes no service policy,
namespace, profile, credential or host networking. Failure never falls back to an
unfiltered queue helper. libseccomp API: https://github.com/seccomp/libseccomp
"""
import ctypes
import errno
import os
import resource
import sys


def main():
    if len(sys.argv) != 1:
        raise RuntimeError("Arguments are not accepted")
    libc = ctypes.CDLL(None, use_errno=True)
    libc.prctl.argtypes = [ctypes.c_int] + [ctypes.c_ulong] * 4
    libc.prctl.restype = ctypes.c_int
    if libc.prctl(38, 1, 0, 0, 0) != 0:  # PR_SET_NO_NEW_PRIVS
        raise RuntimeError("Could not restrict the queue helper")
    seccomp = ctypes.CDLL("libseccomp.so.2", use_errno=True)
    seccomp.seccomp_init.argtypes = [ctypes.c_uint32]
    seccomp.seccomp_init.restype = ctypes.c_void_p
    seccomp.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
    seccomp.seccomp_syscall_resolve_name.restype = ctypes.c_int
    seccomp.seccomp_rule_add_array.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint, ctypes.c_void_p]
    seccomp.seccomp_rule_add_array.restype = ctypes.c_int
    seccomp.seccomp_load.argtypes = [ctypes.c_void_p]
    seccomp.seccomp_load.restype = ctypes.c_int
    seccomp.seccomp_release.argtypes = [ctypes.c_void_p]
    context = seccomp.seccomp_init(0x7FFF0000)  # SCMP_ACT_ALLOW
    if not context:
        raise RuntimeError("Could not initialize the queue helper restriction")
    try:
        # No new sockets, borrowed sockets, io_uring socket operations or access
        # to another process's descriptors/memory. libseccomp rejects other ABIs.
        for name in ["socket", "connect", "bind", "listen", "accept", "accept4",
                     "io_uring_setup", "pidfd_getfd", "ptrace", "process_vm_readv", "process_vm_writev"]:
            syscall = seccomp.seccomp_syscall_resolve_name(name.encode())
            error = errno.ENOSYS if name == "io_uring_setup" else errno.EPERM
            if syscall < 0 or seccomp.seccomp_rule_add_array(context, 0x00050000 | error, syscall, 0, None) != 0:
                raise RuntimeError("Required queue helper restriction unavailable")
        if seccomp.seccomp_load(context) != 0:
            raise RuntimeError("Could not apply the queue helper restriction")
    finally:
        seccomp.seccomp_release(context)
    # Only the three explicitly supplied protocol pipes may survive exec.
    limit = resource.getrlimit(resource.RLIMIT_NOFILE)[1]
    os.closerange(3, min(limit if limit != resource.RLIM_INFINITY else 1 << 20, 1 << 20))
    exe = "/usr/lib/chatgpt/resources/codex"
    os.execv(exe, [exe, "app-server", "--listen", "stdio://"])


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.stderr.write("Codex queue isolation unavailable; no queue helper started.\n")
        sys.exit(1)
