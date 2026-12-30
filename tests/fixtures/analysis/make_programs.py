#!/usr/bin/env python3
"""Make the small programs tests/analysis-vectors.mjs reads, and
programs.json: what pyelftools, pefile and LIEF find in them, none of which
had a part in this project.

    python3 tests/fixtures/analysis/make_programs.py
    python3 tests/fixtures/analysis/make_programs.py describe FILE...

Needs gcc, clang, lld, llvm, MinGW-w64, openssl, and Python's pyelftools,
pefile and lief. The programs do nothing and are never run. They stay in the
repository, since every version of a compiler gives other ones.
"""
import gzip
import json
import os
import struct
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'programs')

HELLO = r'''
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
__attribute__((visibility("default"))) int shared_value = 5;
__attribute__((visibility("default"))) int shared_function(const char *text) { char room[64]; strcpy(room, text); return printf("%s %d\n", room, atoi(room)); }
int main(int argc, char **argv) { return shared_function(argv[argc - 1]); }
'''
BARE = 'int value = 7; const char words[] = "bare"; int helper(int n) { return n * value; } void _start(void) { helper(words[0]); for (;;) {} }'
WINDOWS = r'''
#include <winsock2.h>
#include <windows.h>
#include <stdio.h>
__declspec(dllexport) int exported_one(int n) { return n + 1; }
__declspec(dllexport) int exported_two(int n) { return n + 2; }
static void NTAPI early(PVOID a, DWORD b, PVOID c) { }
__attribute__((section(".CRT$XLB"), used)) PIMAGE_TLS_CALLBACK call_early = early;
int main(void) { HKEY key; WSADATA data; WSAStartup(2, &data); RegCreateKeyExA(HKEY_CURRENT_USER, "x", 0, 0, 0, KEY_WRITE, 0, &key, 0); printf("%d", IsDebuggerPresent()); return exported_one(1); }
'''
RESOURCE = r'''
#include <winver.h>
1 VERSIONINFO FILEVERSION 1,2,3,4 PRODUCTVERSION 5,6,7,8 FILEOS 0x4 FILETYPE 0x1
BEGIN
 BLOCK "StringFileInfo" BEGIN BLOCK "041f04b0" BEGIN
  VALUE "CompanyName", "Örnek Yazılım" VALUE "FileDescription", "A program for tests" VALUE "FileVersion", "1.2.3.4" VALUE "OriginalFilename", "sample.exe" VALUE "ProductName", "Sample" VALUE "Odd", "x"
 END END
 BLOCK "VarFileInfo" BEGIN VALUE "Translation", 0x41f, 1200 END
END
1 24 "app.manifest"
'''
MANIFEST = '<?xml version="1.0" encoding="UTF-8"?><assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0"><trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="requireAdministrator" uiAccess="false"/></requestedPrivileges></security></trustInfo></assembly>'
STUB = '''--- !tapi-tbd
tbd-version: 4
targets: [ x86_64-macos, arm64-macos ]
install-name: '/usr/lib/libSystem.B.dylib'
current-version: 1345.100.2
exports:
  - targets: [ x86_64-macos, arm64-macos ]
    symbols: [ _printf, _connect, _dlopen, ___stack_chk_fail, ___stack_chk_guard, dyld_stub_binder ]
...
'''
APPLE = r'''
int printf(const char *, ...); int connect(int, const void *, unsigned); void *dlopen(const char *, int);
int shared_value = 5; int shared_function(int n) { volatile char room[64]; room[n & 63] = 1; return printf("%d", room[0]); }
int main(void) { dlopen("x", 1); return shared_function(3) + connect(0, 0, 0); }
'''


def sh(command, cwd):
    subprocess.run(command, shell=True, check=True, cwd=cwd, capture_output=True, text=True)


def make(work):
    for name, text in {'hello.c': HELLO, 'bare.c': BARE, 'win.c': WINDOWS, 'win.rc': RESOURCE, 'app.manifest': MANIFEST, 'libSystem.tbd': STUB, 'apple.c': APPLE}.items():
        with open(f'{work}/{name}', 'w', encoding='utf-8') as handle:
            handle.write(text)
    # ELF from gcc, each with another way of being protected or not.
    for name, options in {
        'elf-hard': '-O2 -D_FORTIFY_SOURCE=2 -fstack-protector-all -fPIE -pie -Wl,-z,now,-z,relro -Wl,--build-id=sha1 -g',
        'elf-soft': '-O1 -U_FORTIFY_SOURCE -fno-stack-protector -no-pie -fcf-protection=none -Wl,-z,lazy,-z,norelro,-z,execstack,--build-id=none -s',
        'elf-partial': '-O1 -U_FORTIFY_SOURCE -fno-stack-protector -pie -fPIE -Wl,-z,lazy,-z,relro -Wl,-rpath,/tmp/lib:lib:/opt/x -Wl,--enable-new-dtags',
        'elf-library.so': '-O1 -shared -fPIC -Wl,-soname,libsample.so.1 -Wl,-rpath,$ORIGIN/../lib -Wl,--disable-new-dtags',
        'elf-object.o': '-c',
    }.items():
        sh(f"gcc hello.c -o {name} {options.replace('$ORIGIN', chr(39) + '$ORIGIN' + chr(39))}", work)
    sh('ld.lld --version && clang -target x86_64-linux-gnu -c bare.c -o bare.o -ffreestanding && ld.lld bare.o -o elf-writable -N', work)
    sh('llvm-objcopy --strip-sections elf-hard elf-sectionless', work)
    # Other processors, also with the bytes the other way round.
    for name, target in {'elf-x86': 'i686-linux-gnu', 'elf-arm': 'armv7-linux-gnueabihf', 'elf-arm64': 'aarch64-linux-gnu', 'elf-mips': 'mips-linux-gnu', 'elf-ppc64': 'powerpc64-linux-gnu', 'elf-riscv': 'riscv64-linux-gnu', 'elf-s390': 's390x-linux-gnu'}.items():
        sh(f"clang -target {target} -ffreestanding -fno-pic -c bare.c -o {name}.o {'-mbranch-protection=standard' if 'arm64' in name else ''} && ld.lld {name}.o -o {name} {'-z force-bti' if 'arm64' in name else ''}", work)
    # Libraries of 32 bits and with the bytes the other way round, found by the loader's own tables of either kind.
    with open(f'{work}/shared.c', 'w', encoding='utf-8') as handle:
        handle.write('int connect(int, const void *, unsigned); extern int elsewhere; int shared_value = 4; int shared_function(int n) { return connect(n, 0, 0) + elsewhere; } static int hidden(int n) { return n; } int shared_other(int n) { return hidden(n); }')
    for name, target, table in (('elf-x86.so', 'i686-linux-gnu', 'gnu'), ('elf-mips.so', 'mips-linux-gnu', 'sysv'), ('elf-s390.so', 's390x-linux-gnu', 'gnu'), ('elf-arm64.so', 'aarch64-linux-gnu', 'sysv')):
        sh(f'clang -target {target} -ffreestanding -fPIC -c shared.c -o {name}.o && ld.lld -shared {name}.o -o {name} --hash-style={table} -soname lib{name} -rpath /opt/lib -z now', work)
    # A library that can be started too, as libc.so.6 can, and a program without libraries that may lie anywhere.
    with open(f'{work}/startable.c', 'w', encoding='utf-8') as handle:
        handle.write('#include <unistd.h>\nconst char loader[] __attribute__((section(".interp"))) = "/lib64/ld-linux-x86-64.so.2"; int shared_function(int n) { return n + 1; } void start(void) { write(1, "hi", 2); _exit(0); }')
    sh('gcc -shared -fPIC -O1 startable.c -o elf-startable.so -Wl,-soname,libstartable.so.1,-e,start -s', work)
    sh('clang -target x86_64-linux-gnu -ffreestanding -fPIC -c bare.c -o elf-static-pie.o && ld.lld -pie --no-dynamic-linker elf-static-pie.o -o elf-static-pie', work)
    # And one whose table of functions stays writable, although the rest is made read-only.
    with open(f'{work}/chosen.c', 'w', encoding='utf-8') as handle:
        handle.write('static int a(void){return 1;} static void *pick(void){return a;} int chosen(void) __attribute__((ifunc("pick"))); int other(void) __attribute__((ifunc("pick"))); int (*const table[])(void)={chosen,other}; __attribute__((constructor)) static void early(void){chosen();} void _start(void){chosen();other();for(;;);}')
    sh('gcc -static -nostdlib -fno-pic -no-pie -O0 chosen.c -o elf-static -Wl,-z,relro -Wl,--build-id=none -s', work)
    # PE from MinGW.
    sh('x86_64-w64-mingw32-windres -c 65001 win.rc win64.o', work)
    sh('x86_64-w64-mingw32-gcc win.c win64.o -Os -s -o pe-64.exe -lws2_32 -Wl,--dynamicbase,--nxcompat,--high-entropy-va', work)
    sh('x86_64-w64-mingw32-gcc win.c win64.o -Os -s -o pe-weak.exe -lws2_32 -Wl,--disable-dynamicbase,--disable-nxcompat,--disable-high-entropy-va,--no-insert-timestamp', work)
    sh('x86_64-w64-mingw32-gcc win.c -Os -shared -o pe-library.dll -lws2_32', work)
    # PE from clang and lld, with a file of symbols, and 32 bits.
    sh('printf \'%s\' "LIBRARY kernel32.dll\nEXPORTS\nExitProcess\nWriteProcessMemory\nCreateRemoteThread\nBeep @7 NONAME\n" > k.def && llvm-dlltool -m i386:x86-64 -d k.def -l k64.lib && llvm-dlltool -m i386 -k -d k.def -l k32.lib', work)
    with open(f'{work}/small.c', 'w', encoding='utf-8') as handle:
        handle.write('__declspec(dllimport) void CALL ExitProcess(unsigned); __declspec(dllimport) int CALL WriteProcessMemory(void*,void*,void*,unsigned,void*); __declspec(dllimport) int CALL Beep(unsigned, unsigned); void CALL start(void) { WriteProcessMemory(0,0,0,0,0); Beep(1, 2); ExitProcess(0); }')
    sh('clang -target x86_64-windows-msvc -DCALL= -O1 -g -gcodeview -c small.c -o small64.obj && lld-link small64.obj k64.lib /entry:start /subsystem:console /out:pe-lld.exe /debug /pdb:out.pdb "/pdbaltpath:C:\\\\Users\\\\mira\\\\work\\\\sample.pdb" /guard:cf /cetcompat /release /timestamp:1767225600 /delayload:kernel32.dll /force:unresolved || true', work)
    if not os.path.exists(f'{work}/pe-lld.exe'):
        sh('lld-link small64.obj k64.lib /entry:start /subsystem:console /out:pe-lld.exe /debug /pdb:out.pdb "/pdbaltpath:C:\\\\Users\\\\mira\\\\work\\\\sample.pdb" /cetcompat /release /timestamp:1767225600', work)
    sh('clang -target i686-windows-msvc -DCALL= -O1 -c small.c -o small32.obj && lld-link small32.obj /safeseh:no /entry:start /subsystem:windows,5.1 /out:pe-32.exe k32.lib /Brepro /section:.text,ERW', work)
    sh('i686-w64-mingw32-gcc win.c -Os -shared -s -o pe-32.dll -lws2_32 -Wl,--dynamicbase,--nxcompat', work)
    sign(work, 'pe-64.exe', 'pe-signed.exe')
    with open(f'{work}/pe-32.exe', 'rb') as handle:
        data = handle.read()
    with open(f'{work}/pe-overlay.exe', 'wb') as handle:
        handle.write(data + gzip.compress(b'more', mtime=0) + b'\0' * 100)
    # Mach-O from clang and lld.
    for name, target, options in (('macho-arm64', 'arm64-apple-macos12', ''), ('macho-x64', 'x86_64-apple-macos10.14', '')):
        sh(f'clang -target {target} -fstack-protector-all -c apple.c -o {name}.o && ld64.lld -arch {target.split("-")[0]} -platform_version macos {target.split("macos")[1]} 13.3 {name}.o libSystem.tbd -o {name} -rpath @loader_path/lib {options}', work)
        os.rename(f'{work}/{name}.o', f'{work}/{name}-object.o')
    sh('ld64.lld -arch arm64 -platform_version macos 12.0 13.3 macho-arm64-object.o libSystem.tbd -dylib -install_name @rpath/libsample.dylib -current_version 3.2.1 -o macho-library.dylib', work)
    sh('llvm-strip macho-x64 -o macho-stripped', work)
    sh('llvm-lipo -create macho-arm64 macho-x64 -output macho-universal', work)


def sign(work, source, target):
    """A signature as Authenticode places it; what it signs does not matter here."""
    sh('openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout ca.key -out ca.pem -days 3650 -subj "/C=TR/O=Test Root/CN=Test Root CA" && openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout s.key -out s.csr -subj "/C=TR/O=Example Software Ltd/CN=Example Signer" && openssl x509 -req -in s.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out s.pem -days 700 && printf data > data && openssl cms -sign -binary -in data -signer s.pem -inkey s.key -certfile ca.pem -outform DER -nodetach -out sig.der', work)
    with open(f'{work}/{source}', 'rb') as handle:
        data = bytearray(handle.read())
    with open(f'{work}/sig.der', 'rb') as handle:
        signature = handle.read()
    data += b'\0' * (-len(data) % 8)
    block = struct.pack('<IHH', 8 + len(signature), 0x200, 2) + signature
    block += b'\0' * (-len(block) % 8)
    head = struct.unpack_from('<I', data, 60)[0]
    struct.pack_into('<II', data, head + 24 + 112 + 4 * 8, len(data), len(block))
    with open(f'{work}/{target}', 'wb') as handle:
        handle.write(data + block)


# ---------- What other programs find ----------

def plain(value):
    return value.decode('utf-8', 'replace') if isinstance(value, bytes) else str(value)


def describe_elf(path):
    from elftools.elf.elffile import ELFFile
    from elftools.elf.dynamic import DynamicSection
    from elftools.elf.sections import SymbolTableSection
    with open(path, 'rb') as handle:
        elf = ELFFile(handle)
        found = {'format': 'ELF', 'bits': elf.elfclass, 'little': elf.little_endian, 'machine': elf['e_machine'], 'type': elf['e_type'], 'entry': str(elf['e_entry'])}
        found['sections'] = [[s.name, str(s['sh_addr']), s['sh_size'], s['sh_offset'], bool(s['sh_flags'] & 1), bool(s['sh_flags'] & 4)] for s in elf.iter_sections()][1:]
        found['segments'] = [[str(s['p_vaddr']), s['p_memsz'], s['p_offset'], s['p_filesz'], s['p_flags']] for s in elf.iter_segments()]
        dynamic = next((s for s in elf.iter_segments() if s['p_type'] == 'PT_DYNAMIC'), None) or next((s for s in elf.iter_sections() if isinstance(s, DynamicSection)), None)
        tags = list(dynamic.iter_tags()) if dynamic else []
        found['needed'] = [t.needed for t in tags if t.entry.d_tag == 'DT_NEEDED']
        found['paths'] = [getattr(t, 'runpath', None) or getattr(t, 'rpath', None) for t in tags if t.entry.d_tag in ('DT_RUNPATH', 'DT_RPATH')]
        found['soname'] = next((t.soname for t in tags if t.entry.d_tag == 'DT_SONAME'), '')
        table = elf.get_section_by_name('.dynsym')
        symbols = list(table.iter_symbols())[1:] if isinstance(table, SymbolTableSection) else list(dynamic.iter_symbols())[1:] if dynamic and hasattr(dynamic, 'iter_symbols') else []
        symbols = [s for s in symbols if s.name and s['st_info']['type'] not in ('STT_SECTION', 'STT_FILE')]
        found['imports'] = sorted(s.name for s in symbols if s['st_shndx'] == 'SHN_UNDEF')
        found['exports'] = sorted(s.name for s in symbols if s['st_shndx'] != 'SHN_UNDEF' and s['st_info']['bind'] != 'STB_LOCAL')
        note = elf.get_section_by_name('.note.gnu.build-id')
        found['build'] = next(iter(note.iter_notes()))['n_desc'] if note else ''
        return found


def describe_pe(path):
    import pefile
    pe = pefile.PE(path)
    base = pe.OPTIONAL_HEADER.ImageBase
    found = {'format': 'PE', 'bits': 64 if pe.PE_TYPE == 0x20b else 32, 'machine': pe.FILE_HEADER.Machine, 'time': pe.FILE_HEADER.TimeDateStamp, 'base': str(base), 'entry': str(base + pe.OPTIONAL_HEADER.AddressOfEntryPoint) if pe.OPTIONAL_HEADER.AddressOfEntryPoint else '', 'subsystem': pe.OPTIONAL_HEADER.Subsystem, 'traits': pe.OPTIONAL_HEADER.DllCharacteristics}
    found['sections'] = [[s.Name.rstrip(b'\0').decode('latin-1'), str(base + s.VirtualAddress), s.Misc_VirtualSize, s.PointerToRawData, s.SizeOfRawData, round(s.get_entropy(), 6)] for s in pe.sections]
    libraries = []
    for kind in ('DIRECTORY_ENTRY_IMPORT', 'DIRECTORY_ENTRY_DELAY_IMPORT'):
        for item in getattr(pe, kind, []):
            libraries.append([plain(item.dll), kind.endswith('DELAY_IMPORT'), [plain(i.name) if i.name else f'#{i.ordinal}' for i in item.imports]])
    found['libraries'] = libraries
    found['exports'] = sorted(plain(s.name) for s in pe.DIRECTORY_ENTRY_EXPORT.symbols if s.name) if hasattr(pe, 'DIRECTORY_ENTRY_EXPORT') else []
    found['imphash'] = pe.get_imphash()
    found['checksum'] = [pe.OPTIONAL_HEADER.CheckSum, pe.generate_checksum()]
    found['overlay'] = pe.get_overlay_data_start_offset()
    found['version'] = {plain(k): plain(v) for info in getattr(pe, 'FileInfo', []) for part in info if part.name == 'StringFileInfo' for table in part.StringTable for k, v in table.entries.items()}
    fixed = getattr(pe, 'VS_FIXEDFILEINFO', None)
    found['fixed'] = f'{fixed[0].FileVersionMS >> 16}.{fixed[0].FileVersionMS & 65535}.{fixed[0].FileVersionLS >> 16}.{fixed[0].FileVersionLS & 65535}' if fixed else ''
    found['pdb'] = next((plain(d.entry.PdbFileName.rstrip(b'\0')) for d in getattr(pe, 'DIRECTORY_ENTRY_DEBUG', []) if d.entry and hasattr(d.entry, 'PdbFileName')), '')
    found['tls'] = bool(pe.OPTIONAL_HEADER.DATA_DIRECTORY[9].VirtualAddress)
    return found


def describe_macho(path):
    import lief
    parts = []
    whole = lief.MachO.parse(path)  # kept, as its parts die with it
    for item in whole:
        found = {'bits': 64 if item.header.is_64bit else 32, 'machine': int(item.header.cpu_type) & 0xffffffff, 'type': int(item.header.file_type), 'flags': item.header.flags, 'entry': str(item.entrypoint) if item.has_entrypoint else ''}
        found['segments'] = [[s.name, str(s.virtual_address), s.virtual_size, s.file_offset, s.file_size, s.init_protection] for s in item.segments]
        found['sections'] = [[f'{s.segment_name},{s.name}', str(s.virtual_address), s.size, s.offset] for s in item.sections]
        found['libraries'] = [[l.name, '.'.join(map(str, l.current_version))] for l in item.libraries if l.command != lief.MachO.LoadCommand.TYPE.ID_DYLIB]
        found['paths'] = [r.path for r in item.rpaths]
        found['uuid'] = bytes(item.uuid.uuid).hex() if item.has_uuid else ''
        found['imports'] = sorted(s.name for s in item.symbols if s.category == lief.MachO.Symbol.CATEGORY.UNDEFINED)
        found['exports'] = sorted(s.name for s in item.symbols if s.category == lief.MachO.Symbol.CATEGORY.EXTERNAL)
        found['signed'] = item.has_code_signature
        parts.append(found)
    return {'format': 'Mach-O', 'parts': parts}


def describe(path):
    with open(path, 'rb') as handle:
        start = handle.read(4)
    return describe_elf(path) if start == b'\x7fELF' else describe_pe(path) if start[:2] == b'MZ' else describe_macho(path)


def main():
    if len(sys.argv) > 2 and sys.argv[1] == 'describe':
        answers = {}
        for path in sys.argv[2:]:
            try:
                answers[path] = describe(path)
            except Exception as error:  # a reference that gives up has nothing to say
                answers[path] = {'error': f'{type(error).__name__}: {error}'}
        print(json.dumps(answers))
        return
    with tempfile.TemporaryDirectory() as work:
        make(work)
        os.makedirs(OUT, exist_ok=True)
        answers = {}
        for name in sorted(os.listdir(work)):
            if name.startswith(('elf-', 'pe-', 'macho-')) and not (name.endswith('.o') and name not in ('elf-object.o', 'macho-arm64-object.o')):
                path = f'{work}/{name}'
                answers[name] = describe(path)
                # Not kept as programs somebody could start by mistake.
                with open(path, 'rb') as source, gzip.GzipFile(f'{OUT}/{name}.gz', 'wb', mtime=0) as target:
                    target.write(source.read())
                print(name, os.path.getsize(path), os.path.getsize(f'{OUT}/{name}.gz'))
        with open(os.path.join(HERE, 'programs.json'), 'w', encoding='utf-8') as handle:
            json.dump(answers, handle, ensure_ascii=False, separators=(',', ':'))


if __name__ == '__main__':
    main()
