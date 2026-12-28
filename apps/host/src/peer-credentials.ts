import { dlopen, ptr } from "bun:ffi";
import { windowsPeerUser } from "./state/win32/peer.ts";

/**
 * Who may send control requests on `host.sock` (#4079): only a process of the host's own user. The state dir's 0700 mode
 * is not enough on its own (a state dir pointed at a shared folder, a container mount, a mode changed later), so every
 * connection's peer is read from the kernel before a byte of it is read: `SO_PEERCRED` on Linux, `getpeereid` on macOS,
 * and on Windows the peer process's user SID. A peer whose user cannot be read is refused too.
 */
export type PeerVerdict = { readonly allowed: true } | { readonly allowed: false; readonly reason: string };

/** Judges one accepted connection by its socket's file descriptor. */
export type PeerCheck = (fd: number) => PeerVerdict;

const SOL_SOCKET = 1;
const SO_PEERCRED = 17;

/** The uid of the process at the other end of a Linux Unix socket. */
function linuxPeerUid(): (fd: number) => number {
  const { symbols } = dlopen("libc.so.6", {
    getsockopt: { args: ["i32", "i32", "i32", "ptr", "ptr"], returns: "i32" },
  });
  return (fd) => {
    // struct ucred { pid_t pid; uid_t uid; gid_t gid; }
    const credentials = new Uint32Array(3);
    const length = new Uint32Array([credentials.byteLength]);
    if (symbols.getsockopt(fd, SOL_SOCKET, SO_PEERCRED, ptr(credentials), ptr(length)) !== 0) {
      throw new Error("getsockopt(SO_PEERCRED) failed");
    }
    const uid = credentials[1];
    if (uid === undefined || length[0] !== credentials.byteLength) throw new Error("SO_PEERCRED returned no uid");
    return uid;
  };
}

/** The effective uid of the process at the other end of a macOS Unix socket. */
function darwinPeerUid(): (fd: number) => number {
  const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
    getpeereid: { args: ["i32", "ptr", "ptr"], returns: "i32" },
  });
  return (fd) => {
    const uid = new Uint32Array(1);
    const gid = new Uint32Array(1);
    if (symbols.getpeereid(fd, ptr(uid), ptr(gid)) !== 0) throw new Error("getpeereid failed");
    const value = uid[0];
    if (value === undefined) throw new Error("getpeereid returned no uid");
    return value;
  };
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Allows a peer whose user, as `peerUser` reads it, is `own`; refuses any other user and any peer it cannot read. */
export function sameUserOnly<User extends number | string>(peerUser: (fd: number) => User, own: User): PeerCheck {
  return (fd) => {
    try {
      const user = peerUser(fd);
      return user === own
        ? { allowed: true }
        : { allowed: false, reason: `the caller runs as user ${String(user)}, not this host's user ${String(own)}` };
    } catch (error) {
      return { allowed: false, reason: `the caller's user could not be read (${message(error)})` };
    }
  };
}

const refuseAll =
  (reason: string): PeerCheck =>
  () => ({ allowed: false, reason });

/**
 * The check a caller applies to the host it reached, on the connection it goes on to use: the socket's file was judged by its
 * path. Windows tells this only to the end that listens, and keeps the state folder private by its ACL.
 */
export const listenerCheck = (): PeerCheck =>
  process.platform === "win32" ? () => ({ allowed: true }) : hostPeerCheck();

/** The check the running host applies on this platform; one that cannot be set up refuses every caller. */
export function hostPeerCheck(): PeerCheck {
  try {
    if (process.platform === "win32") {
      const { peerUser, ownUser } = windowsPeerUser();
      return sameUserOnly(peerUser, ownUser);
    }
    const own = process.getuid?.();
    if (own === undefined) return refuseAll("this host's own uid is unknown");
    if (process.platform === "linux") return sameUserOnly(linuxPeerUid(), own);
    if (process.platform === "darwin") return sameUserOnly(darwinPeerUid(), own);
    return refuseAll(`reading a caller's user is not supported on ${process.platform}`);
  } catch (error) {
    return refuseAll(`reading a caller's user could not be set up (${message(error)})`);
  }
}
