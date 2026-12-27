"""How short of memory this Mac is. It only asks the system and changes nothing.

The level is what macOS itself uses to warn programs: 1 normal, 2 warning and
4 critical (NOTE_MEMORYSTATUS_PRESSURE_* in xnu, bsd/sys/event_private.h).
"""

import ctypes
import struct

import note_store

HOST_VM_INFO64 = 4
# vm_statistics64 in <mach/vm_statistics.h>, up to the fields used here.
VM_INFO = struct.Struct("=4I9Q2I4Q4IQ")


def _sysctl(system, name, layout):
    data = ctypes.create_string_buffer(layout.size)
    size = ctypes.c_size_t(layout.size)
    if system.sysctlbyname(name, data, ctypes.byref(size), None, ctypes.c_size_t(0)) or size.value != layout.size:
        raise note_store.NoteError("unsupported")
    return layout.unpack(data.raw)


def read():
    system = ctypes.CDLL(None, use_errno=True)
    level = _sysctl(system, b"kern.memorystatus_vm_pressure_level", struct.Struct("=I"))[0]
    if level not in (1, 2, 4):
        raise note_store.NoteError("unsupported")
    total = _sysctl(system, b"hw.memsize", struct.Struct("=Q"))[0]
    swap = _sysctl(system, b"vm.swapusage", struct.Struct("=3QIi"))[2]
    page = _sysctl(system, b"hw.pagesize", struct.Struct("=Q"))[0]

    system.mach_host_self.restype = ctypes.c_uint32
    data = ctypes.create_string_buffer(VM_INFO.size)
    count = ctypes.c_uint32(VM_INFO.size // 4)
    if system.host_statistics64(ctypes.c_uint32(system.mach_host_self()), HOST_VM_INFO64, data, ctypes.byref(count)):
        raise note_store.NoteError("unsupported")
    info = VM_INFO.unpack(data.raw)
    wired, purgeable, compressor, internal = info[3], info[13], info[19], info[22]
    # What programs do not hold, as Activity Monitor counts it.
    used = (internal - purgeable + wired + compressor) * page
    return {"level": level, "total": total, "swap": swap, "available": max(0, total - used)}
