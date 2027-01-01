# Changelog

All notable changes to Toolkit are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and releases follow [Semantic Versioning](https://semver.org/).

## [1.28.7] - 2027-01-01

Long results no longer hold the page in twelve more tools, and the CSS Minifier handles large style sheets.

### Fixed

- **CSS Minifier:** its time grew with the square of the length in Chromium, so 1 MB took 13 seconds. It now takes under two seconds for 2 MB, with the same result.
- **XML to JSON**
  - Many elements of the same name in one parent took seconds; they no longer do.
  - Elements called `constructor`, `toString` or `__proto__` were written wrongly or left out.

### Changed

- **Long results:** of a result longer than 2,000 lines or 200,000 characters, the page shows the beginning and says so, as CSV to SQL already did. Copying and downloading still give everything. With 2 MB of input the wait in Chromium went from between 4 and 24 seconds to under one. This covers CSV to JSON, XML to JSON, YAML to JSON, JSON to YAML, the TOML / JSON Converter, the JSON, XML and SQL Formatters, the JSON Key Sorter, the Code Beautifier, the Sitemap Generator and the Binary Text Converter.

### Tests

- Known answers in each of these tools for what is shown, copied and downloaded, and a time limit for the CSS Minifier.

## [1.28.6] - 2027-01-01

CSV to SQL no longer holds the page while it shows a long result.

### Changed

- **CSV to SQL:** of a result longer than 2,000 lines or 200,000 characters, the page shows the beginning and says so. Laying out all of it took the browser up to four seconds for 100,000 rows, after every change of an option. Copy, Download and selecting everything in the box still give the whole SQL.

### Tests

- Known answers for what is shown, copied and downloaded, at the limits and for very long lines.

## [1.28.5] - 2027-01-01

Fixes for CSV and SQL with large or unusual input, for keys that stayed in a cleaned recording, and for sign-ins that were missed in a capture.

### Fixed

- **CSV to SQL**
  - With "CREATE TABLE" on, 200,000 rows failed without a message and the SQL of the input before stayed on the page. Long input works now, and any error clears the result and is shown.
  - A column called `user.name` was written as `"user"."name"`, which is an error in SQL. Only the name of the table is divided at its dots now, as in `public.users`.
  - A column called `constructor` got the type `undefined`, and in JSON a row without that field got the text of a function.
- **CSV in every tool**
  - Without a header, `1,5;2,5` was divided at the commas. Beside another delimiter, commas that stand only within numbers are now decimal signs.
  - The line `sep=;` that Excel writes names the delimiter and is no longer a row.
  - Thousands of columns with the same header froze the page.
- **HAR Inspector:** the cleaned copy kept keys deeper inside an object with a secret name, such as `{"token": {"access": {"value": "…"}}}`, those after an inner object, as in `{"password": {"policy": {}, "old": "…"}}`, those in a list of objects, and numbers such as `{"pin": {"value": 482913}}`.
- **PCAP Inspector**
  - Sign-ins are found in forms and JSON of up to 64 KB, in CDATA sections of XML and in the arguments of a GraphQL query.
  - In a capture whose packets are out of order, the answer to a `HEAD` request could hide the next answer, and later requests got the wrong status.
- **Markdown Table Generator**, **HTML to Markdown** and **JSONPath Tester** failed in Chrome on input with about 200,000 rows or items.
- **JSON Schema Generator** failed on a field called `constructor` that not every sample had.

### Tests

- Known answers for all of these, among them lists of 200,000 items, and random conversations no longer fail by chance.

## [1.28.4] - 2027-01-01

Fixes for the Regex Tester when its background worker is late or missing.

### Fixed

- **Regex Tester**
  - A harmless pattern was stopped with "took longer than half a second" when the worker that runs patterns was slow to load, for example from a shared link on a slow connection. The half second now starts when the worker is ready.
  - When the worker could not be loaded, patterns ran on the page itself, where nothing could stop them: `(a+)+$` on a short text froze the tab. No pattern runs without the worker now; the page says so and tries again at the next change.
  - In Turkish, a single match was shown as "1 match".

### Tests

- `tests/audit-regressions.mjs` starts the Regex Tester with a worker that is late, missing or refused, in English and Turkish.

## [1.28.3] - 2027-01-01

Fixes for CSV that lost or changed data, and for results that stayed on the page after a failed run.

### Fixed

- **CSV to JSON**
  - A row with more cells than the header lost the extra cells without a word. They are now kept under names such as `column_3`.
  - Two columns with the same header kept only the last one. The second is now called `name_2`, as in CSV to SQL.
  - Spaces at the end of the last cell were removed, and in tab-separated text an empty first header was lost, which joined two columns.
  - A quote that is never closed, or text after a closing quote, was read as if it were right. It is now an error that names the line. A quote inside an unquoted cell, as in `5" pipe`, stays as it is.
- **CSV to SQL** had the same two faults with spaces and with an empty first header.
- **CSV Viewer** reads semicolon, tab and pipe separated text too; it opened `.tsv` files but put each row in one cell. A quote inside a cell no longer swallows the rows after it.
- **Markdown Table Generator** reports a quote that is not closed instead of putting the rest of the text in one cell.
- **Old results:** 46 tools, among them HMAC, Base32, Random Number, JSON Formatter, AES-GCM and the cURL Builder, left the last result on the page when a run failed, ready to be copied for the new input. A failed run now clears it.
- **Copy buttons** said "copied" even when the browser refused the older way of copying.
- **Home page:** a search that finds nothing says so; the message was there but never shown.
- **SVG Optimizer:** Download without a result no longer saves an empty file.

### Added

- The licence of JetBrains Mono (SIL Open Font License 1.1) is published beside the font.

### Tests

- One CSV reader, `core/csv.js`, serves all four tools. It agreed with Python's strict `csv` module on 120,000 random texts.
- 52 runs in 44 tools check that a failed run leaves no result; refused copies and the empty home page search have their own checks.

## [1.28.2] - 2026-12-31

Fixes for the tools that look for passwords and keys. PCAP Inspector, HAR Inspector and Sensitive Data Scanner now share one list of names.

### Fixed

- **PCAP Inspector**
  - The list of requests hid too much: `max_tokens=5` and `token_type=bearer` only speak about a key and are shown again. A field such as `password_hint` is no longer reported as a sign-in.
  - It also hid too little: keys in `key`, `code`, `state`, `session`, `signature` and `SAMLResponse`, and keys known by their form, such as JSON Web Tokens, stood in the list. `[SECRET]` now stands in their place.
  - Requests with a long random part in their path, such as `/reset-password/...`, are pointed out, as in the HAR Inspector.
  - VXLAN packets with a group or with reserved bits set are unpacked, as RFC 7348 asks.
  - More sign-ins are found: forms sent in chunks, JSON sent as plain text or without a type, passwords in XML, IMAP names sent after their length, and FTP or mail on another port when the capture begins with the greeting. The user is also found in fields such as `log` and `uid`, and names with accents are read correctly.
- **HAR Inspector**: the cleaned copy kept keys in addresses without a computer's name in headers (`Link`, `report-uri`), in objects such as `"session": {"id": "..."}` and `"password": {"value": "..."}`, and in binary WebSocket messages that hold text.
- **Sensitive Data Scanner**: long random values beside `secret_id`, `credentials`, `passwords`, `signature` and `authorization` are found.
- All three know more names, among them `sshKey`, `hmacKey`, `resetCode`, `activationCode`, `pwdHash` and the words for password in Danish, Finnish and the German plural.

### Tests

- The capture with tunnels holds packets with a group and with every reserved bit set, compared with tshark.
- Forms in chunks of random sizes, several requests in a row, cut at random places; new cases for every fix above, among them programs and settings that must stay as they are.

## [1.28.1] - 2026-12-30

Fixes for the two tools that came with 1.28.0, PCAP Inspector and Executable Inspector.

### Fixed

- **PCAP Inspector**
  - A packet with thousands of short HTTP requests kept the whole capture from opening. It now opens at once.
  - The password itself stood in the list of sign-ins as the name of the user when it was sent in a field such as `userPassword`. Passwords in the address of a request stood in the list of requests; `[PASSWORD]` or `[SECRET]` now stands in their place, also for those in JSON or in an address inside the address.
  - More sign-ins without encryption are found: passwords in JSON and in forms sent in parts, sign-ins to a proxy, access tokens (`Bearer`), Redis, LDAP, MQTT, IRC and the community names of SNMP 1 and 2.
  - Looks inside VXLAN tunnels, so that the names, requests and conversations in them are listed.
- **Executable Inspector**
  - Small files made for the purpose, with tens of thousands of libraries or thousands of sections, held the page up for many seconds.
  - Large programs no longer hold the page up: the checksums are made beside it, in a worker. MD5 is about four times faster in Firefox, in File Checksum too.
- **HAR Inspector** and **Sensitive Data Scanner**: Turkish plural names such as `kullaniciSifreleri` count as names of passwords; `sifreleme` and `sifrelenmis`, which are about encryption, still do not.

### Tests

- Two new groups in `tests/analysis-vectors.mjs`: `hostile`, with captures and programs made to keep a reader busy, and `hidden`, with 4,000 random addresses that hold a password somewhere, encoded up to four times.
- Two new captures: sign-ins of real programs (curl, ldap3, redis, paho-mqtt and net-snmp) and packets in tunnels, compared with tshark. Sign-ins of nine more kinds are cut at random places.

## [1.28.0] - 2026-12-30

Two new tools in the Analysis category, PCAP Inspector and Executable Inspector, and an important fix for the HAR Inspector, which still left some passwords in its cleaned copies.

### Added

- **PCAP Inspector** (tool 165) opens the network captures that Wireshark, tcpdump and routers save: pcap and pcapng, also packed with gzip, up to two million packets.
  - It lists the conversations, the addresses with their names, the protocols, the names asked for (DNS), the HTTP requests with their answers, and the encrypted connections with their TLS version. Requests are found and matched with their answers behind lost packets too, and an answer that the capture lost is named so. Names of addresses come from the capture itself; nothing is looked up.
  - It points out sign-ins sent without encryption (HTTP, forms, FTP, SMTP, POP3, IMAP), keys stored in the file, port and network scans, addresses that two devices answer for, outdated TLS, lost, refused and unanswered connections, and gaps in the recording. Passwords found are counted, but not listed.
  - The data of a conversation is put back in order, with repeated packets left out and missing parts named, and each side can be saved. Every packet can be opened with its headers and bytes.
  - Packets can be filtered by address, address with port, network, port, protocol, name and time, on a chart too, and the ones that are left can be saved as a new capture.
- **Executable Inspector** (tool 166) shows how a program or library is built, without running it: EXE, DLL and SYS files of Windows, ELF files of Linux and other systems, and Mach-O files of macOS, also those for several processors.
  - It shows the processor, the system, the build date, the compiler, version data, the libraries and functions a program needs and offers, and its sections with their rights and entropy.
  - It says which protections are on: random addresses, data that does not run, stack guards, read-only link tables, checked calls and the shadow stack.
  - It points out packed code, memory that may be both written and run, a start outside the code, data after the end of the program, missing parts, unsafe library folders and user names in build paths. It names who signed the file, and says that the signature itself was not checked.
  - It gives the SHA-256, SHA-1 and MD5 checksums and the import hash. It is not a virus scanner, and never calls a file safe.

### Fixed

- **HAR Inspector**: the cleaned copies of 1.26.0 and 1.27.0 kept passwords and keys in bodies that write them in another way than their format does: `{"name": "password", "value": "..."}`, GraphQL inside JSON or an address, YAML, XML with CDATA, forms of a web page, texts inside scripts, settings, connection strings and plain text. They also kept keys in `Sec-WebSocket-Protocol` and passwords in comments and in the fields that browsers add. If you shared a copy made with one of them, look through it again and change the passwords and keys it holds. Bodies now also pass through the rules of the Sensitive Data Scanner. A word right after a name such as `password:` is taken out even when it may be part of a sentence.
- **Sensitive Data Scanner**
  - Finds passwords and keys that are declared with a type, as in Rust, TypeScript, Go, Kotlin, Swift, Python, C and C#, and in `#define`.
  - Knows more names, among them `psk`, `gizliAnahtar` and `apiAnahtari`, the passwords in `nmcli` commands, codes sent for one use such as `verification code: ...` in seven languages, and names with letters outside English in lists of names and values.
  - Finds passwords in CDATA, in password fields of web pages, in lists such as `"passwords": ["..."]`, in serialized PHP, in `{"value": "...", "name": "password"}`, in `user%5Bpassword%5D=...`, and those made only of letters in connection strings.
  - Finds telephone numbers written as they are at home in Türkiye, such as 0532 123 45 67.
- **IOC Extractor**
  - Writes a second address inside an address safely as well: `hxxp[://]evil[.]example/?u=hxxp[://]other[.]example`.
  - Finds `.onion` and `.i2p` names, both ends of a range such as `45.77.10.1-45.77.10.9`, Monero addresses whose check is right, `*.evil.com`, `evil.com[1]`, `evil.com(C2)`, `Evil-C2.COM`, `evil.sh/gate.php`, `C:/Users/...` with its drive and `hxxp:\\evil[.]com`.
  - Reads addresses written as one number, in octal or in hexadecimal as browsers do: `http://3627734734/` is 216.58.214.206. It was called private before.
  - Keeps `http://user:p@ss@evil.com/a` whole, no longer takes `main.rs` and `README.md` for domains, and no longer takes the AS400 computer for a network.
  - Keeps quoted paths with spaces whole, such as `"C:\Program Files\Evil Corp\a b.exe"`, and finds `_evil.com_` and `evil.com->45.9.148.3`.

### Tests

- `tests/analysis-vectors.mjs` has four new groups with more than 23,000 checks. 26 captures, of real traffic between programs and of packets made for the purpose, are compared with tshark: times, addresses, ports, headers, conversations, names, requests, TLS connections and the data of every conversation. 700 random conversations with lost, late, repeated and overlapping packets are compared with a simple model. 500 random web conversations, cut, mixed up or with lost packets, have to give every request with its answer.
- 35 small programs for eight kinds of processors, made with GCC, Clang, LLD and MinGW, are compared with pyelftools, pefile, LIEF and readelf. The scripts that make the captures, the programs and the answers stand beside them in `tests/fixtures/analysis/`. The programs do nothing and are never run.
- Thousands of cut and damaged captures and programs have to be read in part or refused, without a crash and in time, and so do captures made to keep a reader busy.
- `tests/tool-vectors.mjs` checks both pages in Firefox and Chromium, `tests/audit-regressions.mjs` their Turkish pages and the narrowest phone, and the axe audit both with their results on show. Faults were put into the engines on purpose, and checks were added for the ones that went unnoticed.
- What was missed has tests of its own, with many variations and with texts that look alike and must stay: 30 ways of writing a field in the places of a recording, 27 ways of declaring a value, 1,500 random numeric addresses compared with the address parser of Node, and Keccak compared with Node's SHA-3.

## [1.27.0] - 2026-12-30

Two new tools in the Analysis category, Sensitive Data Scanner and IOC Extractor, and an important fix for the HAR Inspector, which left some secrets in its cleaned copies.

### Added

- **Sensitive Data Scanner** (tool 163) looks through a text or a text file of up to 128 MB for what should not be shared, and saves a copy without it.
  - It finds passwords and keys by their names in settings, code, JSON, XML and command lines, private keys, the access keys of over 40 services, JSON Web Tokens, sign-in headers, cookies and password hashes. A password found once is also found wherever else it stands.
  - It looks inside texts that were put into other texts: JSON in JSON, cells of a CSV file, web pages, encoded addresses, logs, replies, diffs and lists with line numbers. The copy of a JSON file is still JSON.
  - It finds email addresses, phone numbers, payment cards, IBANs, the national numbers of 12 countries, dates of birth and network addresses, and words of your own such as names. Cards, IBANs and most national numbers count only when their check digits are right.
  - Every finding says why it was taken for one, and whether it is a value reserved for examples or tests. Values stay hidden until you ask for them, and any of them can be left in the copy.
  - The copy holds the kind of each value, a number for each different one, or stars. Everything else in the file stays byte for byte, also in UTF-16 and older encodings. A report lists the findings without showing them in full.
- **IOC Extractor** (tool 164) lists the indicators of compromise in a threat report, a mail or a log.
  - It reads addresses written so that nobody opens them by accident, such as `hxxps://`, `evil[.]com` and `user[at]site`, and finds web addresses, domains, IP addresses and networks, email addresses, MD5, SHA-1, SHA-256, SHA-512 and ssdeep hashes, file names and paths, registry keys, CVE and ATT&CK numbers, autonomous systems and coin addresses.
  - A domain counts only when its ending exists in the list of IANA. Private, reserved and example addresses, hashes of empty files and file names that could be domains are marked, and domains, addresses and networks of your own can be left out.
  - The list can be copied or saved as CSV, JSON and STIX 2.1, with addresses written safely or as they are.

### Fixed

- **HAR Inspector**: the cleaned copy of 1.26.0 still held secrets whose names it did not know. If you shared a copy made with 1.26.0, look through it again and change the passwords and keys it holds.
  - Headers such as `X-Auth-Key`, `X-Auth`, `X-Session` and `X-Functions-Key`, and every other `X-...-Key` that does not name a cache entry or a similar thing.
  - Passwords under names in other languages (`sifre`, `parola`, `passwort`, `contraseña` and others, with or without accents), and fields such as `encryptionKey`, `sessionKey`, `recoveryCode` and `mfaCode`, in JSON, lists, forms, addresses, XML and scripts.
  - Keys in the path of an address, as Telegram, Slack, Discord, Teams, Zapier, Make and IFTTT use them.
  - Short passwords and keys in answers. Only words of a page, such as `"password": "Your password"`, stay.
- **HAR Inspector** points out addresses with a long random part in their path, such as a link that resets a password. Whether that is a key cannot be known, so it stays in the copy.
- **Archive Inspector**: a name is also called too long when it has more than 255 bytes, which is what Linux counts.

### Tests

- `tests/analysis-vectors.mjs` has six new groups with more than 28,000 checks. Check digits, national numbers, phone numbers, IP addresses and coin addresses are compared with python-stdnum, phonenumbers, Python's ipaddress, base58 and bech32; the answers are in `tests/fixtures/analysis/patterns.json` and are made by the script beside it. Passwords in some fifty kinds of files, written by Python's own writers of those formats and then dressed as logs, replies, diffs, CSV cells and JSON in 24 ways, have to be gone from every copy, and the list of indicators has to stay the same in all of them. Keys planted in random texts have to be gone from the cleaned copy while nothing else changes, reading a text in small parts has to give the same result, and texts made to be slow have to be read within a time limit.
- A new group puts secrets under some eighty names of headers and fields and into the addresses of seven services, in every place a recording has, and checks that none is left in any spelling and nothing harmless is taken out.
- `tests/tool-vectors.mjs` checks both pages in Firefox and Chromium, `tests/audit-regressions.mjs` their Turkish pages and the narrowest phone, and the axe audit both with their results on show. Faults were put into the engines and pages on purpose, and checks were added for the ones that went unnoticed.

## [1.26.0] - 2026-12-30

Three new tools in the Analysis category: HAR Inspector, HTTP Message Diff and Log Inspector.

### Added

- **HAR Inspector** (tool 160) opens the network recordings that the developer tools of Chrome, Edge, Firefox and Safari export.
  - Every request with its status, kind, size, duration and place in time, filtered by address, kind or findings, and sorted by duration or size. A chosen request shows its timings, headers and bodies.
  - It points out requests that failed, were refused, were slow, large, unencrypted or repeated, and text sent without compression.
  - It counts the cookies, sign-in headers, keys and passwords in the recording and saves a copy without them. Names stay and values are replaced by the word REMOVED; a value removed in one place is also removed wherever else it appears. All address parameters and whole bodies can be left out too, and the page says what personal data a copy may still hold.
- **HTTP Message Diff** (tool 161) compares two requests or two responses by what they mean.
  - Header names in another case, lists in another order, cookies, address parameters and JSON written another way count as the same meaning, fields such as `Date` as changing every time, and everything else as a real difference. Nothing is hidden: each difference is listed with its weight.
  - JSON bodies are compared field by field with exact numbers, forms by parameter, multipart bodies part by part and other text line by line.
  - It names mistakes in the messages, such as a wrong `Content-Length`, a missing `Host` and the header combinations used for request smuggling.
- **Log Inspector** (tool 162) reads logs of up to five million entries in parts, also packed with gzip.
  - It recognises Apache and Nginx logs, syslog, JSON lines, logfmt, Kubernetes and Android logs, and any log whose lines start with a time or a level. Stack traces stay with their entry.
  - Entries can be filtered by level, time and text, and saved. Messages that differ only in numbers, addresses and identifiers are counted together.
  - A chart shows errors, warnings and other entries over time, and a chosen bar shows its entries. Bursts of errors, silent gaps, clocks that go back and hidden terminal commands are pointed out.

### Fixed

- **CSV Viewer**: on the Turkish page, cells such as `Name` or `Status` were shown translated. The table now shows the data as it is.
- **Archive Inspector**: an invisible joining character next to the last dot or at the end of a name (`invoice.pdf`, U+200D, `.exe`) hid a disguised program, which was then reported only as a note since 1.25.1. Endings are now read without the characters nobody sees.
- **Archive Inspector**: small files made on purpose no longer freeze the page. Hundreds of thousands of shared TAR records, an owner name of megabytes, a name of millions of characters and a gzip or ZIP file that unpacks to a gigabyte held it for 3 to 36 seconds or longer; now it keeps answering while it works, and another file can be chosen meanwhile. Owner names count towards the limit on the length of the list.
- **Archive Inspector**: names longer than 255 characters are pointed out. Very long texts are shown with their beginning and end, and stay whole in the JSON report.

### Tests

- `tests/analysis-vectors.mjs` has three new groups with more than 12,000 checks. Recordings exported by Chromium and Firefox hold planted secrets, none of which may be left in the cleaned copy while nothing else may change; HTTP messages are compared with Node's HTTP parser and line differences with GNU `diff`; logs written by Python, Go and Ruby, and others in the documented formats of Apache, Nginx and syslog, are read back event by event and searched against `grep` and `wc`. Thousands of inputs are damaged at random, and very long ones have to be read within a time limit.
- `tests/tool-vectors.mjs` checks the three pages in Firefox and Chromium, `tests/audit-regressions.mjs` their Turkish pages and the narrowest phone, and the axe audit each with its results on show. Faults were put into the engines and pages on purpose, and checks were added for the ones that went unnoticed.
- The hostile archives are opened in the browser too, where the longest time the page goes without answering is measured. These checks fail on the code of 1.25.1.
- In Firefox the browser tests now wait for the Turkish page an English address leads to, as they already did in Chromium. On a busy computer they could look at it half loaded. The axe audit runs in four processes, because Firefox stops answering a Node 22 process after 4,097 messages.

## [1.25.1] - 2026-12-29

Fixes for the Archive Inspector: a small archive could freeze the page, harmless names were called dangerous, and some disguised programs went unnoticed. JSON errors on the Turkish pages read properly in Chrome again.

### Fixed

- **Archive Inspector** no longer freezes on archives made to stall it.
  - One path 64,000 folders deep, in a file of a few hundred bytes, held the page for 15 to 30 seconds and was then reported as free of problems. It now opens at once.
  - Names made of tens of thousands of slashes or spaces took several seconds each. They no longer do.
  - A small TAR.GZ can hold gigabytes of names. They are now checked in short turns that leave the page usable, and the list ends after 32 million characters of names, with the usual note that only the first entries are listed.
- Names with joining characters, as in emoji such as a family and in Persian words, are a note instead of a danger. Between Latin letters or digits, where they only hide something, they are still a danger, and so are characters that reverse the text.
- Scripts such as `index.html.js` and `data.csv.js`, ordinary in web projects, are a note instead of "disguised program".
- Disguised programs are also found when they end in `.sh`, `.command`, `.desktop`, `.appimage` or `.app`, and Office files with macros (`.docm`, `.xlsm`, `.pptm`) when their name pretends to be another document, such as `report.docx.docm`. A macOS program is a folder, so the first entry of each one is marked.
- On the Turkish pages, Chrome and other Chromium browsers showed JSON errors twice, one inside the other, and some of them partly or wholly in English. Every browser's message is now translated once, with the line and column where the browser gives them.
- **Binary Inspector**: on the Turkish page, the choice of string kinds no longer sticks out of the card on phones 320 pixels wide in Chromium browsers.

### Added

- **Archive Inspector** warns about paths more than 100 folders deep.

### Tests

- `tests/analysis-vectors.mjs` opens the archive that froze the page, names of 60,000 characters of several kinds, and a list of very long names, each within a time limit. It also compares the search for entries behind links with a plain one on 1,500 random archives.
- Two suites failed in Chromium once a test had chosen Turkish, because the test browser did not expect to be sent on to the Turkish page. It now waits for the page it ends up on. Running to the end again, they found the two Chromium problems above, and check the JSON messages of all browser engines.
- The Video to MP4 checks no longer depend on which track a browser's recorder writes first.
- The shell scripts are executable in Git, as the README runs them, and the site audit checks that they stay so.

## [1.25.0] - 2026-12-28

A new Analysis category with three tools: Binary Inspector, File Comparison and Archive Inspector.

### Added

- **Analysis** is a new category for looking inside files and finding out what is wrong with them. Its tools read files of any size in parts, name what they find and never call a file safe: they say what their checks did not find.
- **Binary Inspector** (tool 157) opens any file as bytes.
  - A hex view with the text beside it, moved by mouse or keyboard, with selections to copy (hex, C array, Base64 or text) or save.
  - The value at the selected byte as integers, floating point numbers, LEB128, a UTF-8 character, Unix, Windows and MS-DOS times and a GUID, little or big endian.
  - Search for bytes (with `??` for any byte) or for UTF-8 and UTF-16 text, the strings in the file with their offsets, and the entropy along it.
  - The file type from its content, with a note when the name says something else.
- **File Comparison** (tool 158) compares two files byte by byte.
  - "Same positions" lists every range that differs, in files of any size. "Find insertions" aligns files up to 32 MB first, so one added byte does not make the rest look different.
  - Both files are shown side by side at each difference, and the result can be copied or saved as JSON.
  - For two texts it says when they differ only in line endings, encoding, a byte order mark, spaces at line ends or the last line break.
- **Archive Inspector** (tool 159) lists what is in a ZIP (with ZIP64, and files built on ZIP such as JAR, APK, DOCX and EPUB), TAR, gzip or TAR.GZ file without unpacking it to disk.
  - It warns about paths that leave the folder (Zip Slip), absolute paths, links that lead outside, programs disguised as documents, hidden characters in names, repeated names and names Windows refuses.
  - For ZIP files it compares the archive's list with each entry's own header, and finds entries the list leaves out, entries that share data and foreign data between them.
  - It checks every entry against its checksum, saves single entries, and refuses to save one that is damaged. Entries that are encrypted or packed with BZIP2, LZMA or Zstandard are listed but not opened.
- The copyright years on every page move on by themselves: a yearly workflow updates them on 1 January, commits the change and deploys the site.

### Changed

- The checksum the ZIP writer uses can now be computed in parts, for files larger than memory.
- The category tabs on the home page stand a little closer together, so all eleven fit on one line in both languages.

### Tests

- `tests/analysis-vectors.mjs` is a new suite of more than 40,000 checks that runs the engines of the three tools in Node against other programs: DEFLATE against zlib, archives against Python's `zipfile` and `tarfile`, strings against GNU `strings`, and comparisons against `cmp`. Thousands of streams and archives are damaged or cut at random and must be refused or reported the way the reference does.
- `tests/fixtures/analysis/` holds small archives made with Info-ZIP, GNU tar, bsdtar and Python, and others written field by field to mislead, with the script that makes them.
- The engines and the pages were also tested with faults put into them on purpose, and checks were added for the ones that went unnoticed.
- `tests/tool-vectors.mjs` checks the three pages in Firefox and Chromium: selections, keys, values, searches, reports, saved files, limits and files that vanish while they are open. `tests/audit-regressions.mjs` checks their Turkish pages and that they fit the narrowest phone, and the axe audit checks each with a file open.
- Outside the suites, 190 archives were read and compared with Python, a set of malformed ones with Go's readers, an archive of 70,000 entries and one of 4.5 GB.

## [1.24.0] - 2026-12-17

Two new Media tools, Video Inspector and Video to MP4, and the Video Trimmer can keep the sound alone.

### Added

- **Video Inspector** (tool 155) shows what is inside an MP4, MOV, M4A, WebM or Matroska (MKV) file, reading only its headers and frame index, so even a large file opens at once.
  - The file: container, size, length, overall bit rate, whether its index comes first (fast start), the creation date and the application that wrote it.
  - Each track: the codec with its profile and level, the codec string browsers use (such as `avc1.640028`, `hvc1`, `av01`, `vp09`, `mp4a.40.2` or `opus`), picture size, rotation, frame rate, keyframe count and the gaps between keyframes, B-frames, sample rate, channels, bit depth, bit rate and language.
  - It asks this browser whether it can play that exact type and codec string, and the whole report can be copied or downloaded as JSON.
- **Video to MP4** (tool 156) turns a WebM or Matroska video, a Screen Recorder recording, a MOV file or a fragmented MP4 into a plain MP4 with its index first, copying the frames and the sound as they are, so nothing loses quality and the conversion takes moments.
  - From WebM and Matroska it copies H.264, HEVC, AV1 and VP9 pictures and AAC, Opus and MP3 sound. Frame times are rebuilt so B-frames stay in order, and the sound starts and ends on the same sample as in the source.
  - Chrome's H.264 recordings, which carry no decoder settings, are given them, so the MP4 plays everywhere.
  - From MOV and fragmented MP4 files it writes the sound entries an MP4 expects (a MOV's QuickTime sound description becomes the standard one) and HEVC as `hvc1`, the entry Safari needs, with its parameter sets marked complete (`hev1` when the frames repeat them).
  - VP8, Theora, ProRes and Motion JPEG pictures cannot go into an MP4 and are refused; sound an MP4 cannot hold (Vorbis, FLAC from a WebM, PCM and others) is left out and named. A file of sound alone becomes an M4A.
- **Video Trimmer** can keep only the sound of a part ("What to keep: Sound only"): an MP4 or MOV gives an M4A file, a WebM a WebM of sound and an MKV an MKA file, copied as they are. Without pictures the part starts where you choose (an MP4 exactly; a WebM on the sound block that holds the start), so the keyframe choice is turned off. The option is turned off for files without sound.

### Changed

- **Video Trimmer** keeps one sound frame before a part that starts inside it and skips it through the edit list, so the first AAC frame sounds the same as in the source, and it honours the end of a source's edit list.
- The video reader and writer the trimmer used is now shared by the three video tools, and is cached for offline use with the rest of the site.

### Tests

- `tests/tool-vectors.mjs` builds MP4 files with the HEVC, AV1, VP9, HE-AAC, MP3 and Opus settings ffmpeg writes (with rotation, languages and a creation date) and checks the Video Inspector's report, its copy and download and a file that is not a video; it converts browser recordings (VP9 WebM, H.264 Matroska written by Chrome, fragmented MP4, Opus sound) to MP4, then plays and seeks in each, checks that VP8 is refused, and cuts the sound of recordings that now carry a tone. It passes in Firefox and Chromium.
- `tests/audit-regressions.mjs` checks both new tools and the trimmer's sound only option on their Turkish pages (labels, numbers, dates, the result and a refusal), and the axe audit checks each with a file open.
- `tests/fixtures/video/` holds nine small videos made with ffmpeg (H.264 with B-frames, HEVC, AV1 and 10-bit VP9; AAC, Opus and MP3; Matroska, WebM, MOV, fragmented MP4, laced Opus, PCM sound and ProRes) and what ffprobe reads from them. `tests/tool-vectors.mjs` converts them and reads the MP4s back with a reader of its own: every frame and sound packet must be the source's, byte for byte, with its keyframe flag and its time, and each decoder configuration must match the one ffmpeg writes. It also cuts the MOV with the trimmer, picture and sound and sound alone, and checks that PCM is left out and ProRes refused. It runs in Firefox, so CI checks it too, and in Chromium. Three deliberate bugs (an hvcC not marked complete, Opus sound starting 1 ms late, a MOV's AAC settings dropped) each made it fail.
- Outside the suites, 27 files were converted and checked against ffmpeg: every frame, frame time and decoded sound sample equal to the source's.

## [1.23.0] - 2026-12-12

A new Media tool, Video Trimmer, cuts a part out of a video without re-encoding it.

### Added

- **Video Trimmer** (tool 154) cuts a part out of an MP4, MOV, WebM or Matroska (MKV) file, or a Screen Recorder recording, and saves it in the same format. The frames and the sound are copied as they are, so nothing loses quality and even a long video is cut in moments. A part can only start on a keyframe, so the tool shows the keyframe it will start on, lets you start at the keyframe after instead, and has Previous and Next keyframe buttons to find them in the player; the end is exact.
  - MP4 and MOV files, including the fragmented MP4 that browsers record, get new sample tables and an edit list, so B-frames and the start of the sound stay in step with the picture.
  - WebM and Matroska files, including live recordings whose clusters have no size, get new clusters, their real duration and cues, so players can seek in the cut.
  - Picture and sound tracks are kept; subtitles, chapters and other tracks are left out. A recording cut off while it was written is cut up to its last whole frame.
  - The source is read in parts. A cut MP4 is written straight from slices of the source, so it needs little memory; a cut WebM, MKV or fragmented MP4 is put together in memory, because Firefox cannot seek in a file made of many slices.

### Tests

- `tests/tool-vectors.mjs` cuts the sample clip and plays each cut, checking its length and that its frames come from the right seconds, and cuts recordings made by the browser's own MediaRecorder (WebM, and MP4 where the browser writes it), then seeks in them. It passes in Firefox and Chromium.
- `tests/audit-regressions.mjs` checks the trimmer's notes on its Turkish page, and the axe audit checks it with a video open and cut.
- Outside the suites, 20 files were cut and checked: H.264, VP8 and VP9 with AAC, Opus and Vorbis sound, with and without B-frames, open GOP, fragmented, streamed, cut off, half an hour long, with clusters and frames larger than 4 MB, with subtitles, and sound alone. Every cut decoded in ffmpeg with every frame equal to the source's and the sound within 0.4 ms of the picture, and loaded, lasted as long as it should and could be sought in Firefox and Chromium.

## [1.22.15] - 2026-12-12

YAML keys can carry anchors and tags or be written with "?", and dates follow the page's language.

### Fixed

- **YAML to JSON** and **Docker Run to Compose** read keys with anchors or tags (`&a key:`, `!!str 1:`, `!<tag:yaml.org,2002:str> key:`), alias keys (`*a : value`) and explicit `? key` entries with their `: value` line; these were refused. A key that is a list or a mapping gets a clear error, since JSON has no such key.
- **YAML to JSON** keeps the tab of a `\<tab>` escape at the end of a double-quoted line, reads `*a:` as the alias `a:`, and treats the `!` tag as text. Two anchors on one value, an alias with an anchor and a list or mapping on the `---` line are still refused. The parser now passes 300 of the 352 yaml-test-suite cases, up from 275.
- **JWT Decoder** and **Timestamp Converter** write dates in the page's language instead of the browser's, so Turkish pages show dates such as `15.11.2023 01:13:20`.

### Tests

- `tests/conversion-regressions.mjs` covers the new key forms, the escaped tab and the refused documents; `tests/audit-regressions.mjs` checks the Turkish dates.

## [1.22.14] - 2026-12-12

Turkish pages show no more English leftovers in messages and results.

### Fixed

- **Turkish pages** show the browser's own JSON errors as "Geçersiz JSON, satır X, sütun Y", keeping the browser's detail, in the JSON Validator, JWT Signer, AES-GCM and the other JSON tools.
- **Turkish pages** translate "Result copied!" (String Escape, JSONPath Tester, TOML / JSON, Find and Replace), Base64 decode errors, Unicode Inspector output, the TOTP countdown, the Cron Assistant "no matching time" line and the Certificate Inspector size line and toast.

### Tests

- `tests/audit-regressions.mjs` checks these texts on the Turkish JSON Validator, Base64, Unicode Inspector, TOTP and String Escape pages; a sweep of all 153 Turkish tool pages finds no other English text outside examples.

## [1.22.13] - 2026-12-12

The User Agent Parser names more browsers and devices correctly, JSON to code keeps very large whole numbers, and the Fake Data Generator only writes contacts that reach nobody.

### Fixed

- **User Agent Parser** names Opera, Samsung Internet, Yandex Browser and Vivaldi instead of Chrome, reads Chrome and Firefox on iOS and ChromeOS, and shows Android devices without "Mobile" as tablets. "Windows NT 10.0" now reads "Windows 10 or 11": the string cannot tell them apart, and every 64-bit Windows 10 showed as Windows 11. Crawlers and clients such as curl are named and typed "Bot or script" instead of "Desktop". An empty field parses this browser's own string.
- **JSON to Go, Rust, Java, C# and Kotlin** give whole numbers outside the signed 64-bit range a type that holds them (for example `uint64` or `json.Number` in Go, `u64`, `i128` or `u128` in Rust, `BigInteger` in Java) and say so in a note; they became `int64` or `long`, which fails to read them.
- **JSON to TypeScript** warns only about numbers past 2^53; it also warned about safe numbers such as 3000000000.
- **Fake Data Generator** writes emails on reserved example domains and phone numbers in the 555-0100 to 555-0199 range set aside for fiction, instead of gmail.com addresses and dialable numbers. CSV values with line breaks are quoted.

### Tests

- `tests/audit-regressions.mjs` parses eight real User-Agent strings (also in Turkish) and checks 100 fake contacts; `tests/conversion-regressions.mjs` checks the integer types in every language.

## [1.22.12] - 2026-12-12

PEM / JWK Converter reads every common key type, and File Checksum handles files of several gigabytes.

### Fixed

- **PEM / JWK Converter** reads the key type from the algorithm inside the key instead of treating every key as RSA-OAEP. RSA, EC (P-256, P-384, P-521), Ed25519 and X25519 keys convert both ways.
- **PEM / JWK Converter** reads PKCS #1 (`BEGIN RSA PUBLIC KEY`, `BEGIN RSA PRIVATE KEY`) and SEC 1 (`BEGIN EC PRIVATE KEY`, also after an `EC PARAMETERS` block) keys, which failed with the browser's raw "Data provided to an operation does not meet requirements".
- **PEM / JWK Converter** imports JWKS signing keys (`alg: RS256`, `use: sig`, `key_ops`), and a JWKS gives one PEM per key under its `kid`. JWK output holds only the key itself, without the `alg: RSA-OAEP-256` and `key_ops: [encrypt]` that were wrong for signing keys.
- **PEM / JWK Converter** explains damaged Base64, encrypted keys, OpenSSH keys, certificates, unknown PEM types, `oct` keys and unsupported curves in plain words, in English and Turkish.
- **File Checksum** reads files above 128 MiB in parts and hashes them with streaming MD5, SHA-1, SHA-256 and SHA-512, so multi-gigabyte images no longer fail with "Failed to read file". Picking another file stops the older read.

### Tests

- `tests/audit-regressions.mjs` converts PKCS #1, SEC 1, SPKI and PKCS #8 keys (RSA, P-384, Ed25519, X25519) and a JWKS, compared with Node's OpenSSL, checks the damaged and encrypted key messages, and hashes a file in parts with all four algorithms.

## [1.22.11] - 2026-12-12

Data and image tools handle CDATA, local dates, transparent images and every CSS colour format.

### Fixed

- **XML to JSON** keeps CDATA sections: `<a><![CDATA[x<y]]></a>` gave an empty string.
- **Date Duration** starts from today's local date; it used the UTC date, which is still yesterday just after midnight east of Greenwich.
- **Image Compressor** draws on white before saving a JPEG, so transparent areas no longer turn black, and it says when a result is not smaller than the original file.
- **Colour Contrast** rounds the ratio down, as WCAG compares the exact value: 4.497 showed "4.50:1" beside "AA: Fail".
- **Colour Blindness Simulator** reads any CSS colour in the palette field (`hsl()`, `oklch()`, `#rrggbbaa`, names such as `teal`); these were skipped without a word.

### Tests

- `tests/audit-regressions.mjs` covers CDATA, the local start date, a transparent PNG saved as JPEG, contrast rounding and the colour formats.

## [1.22.10] - 2026-12-12

The CSS generators keep working after layers or items are removed, and the grid generator refuses area names that break the CSS.

### Fixed

- **Box Shadow Generator**: after a layer was removed, a layer button could point past the end of the list, and the next change threw an error and stopped the preview. The selected layer now always stays inside the list.
- **Flexbox Playground**: the same after the number of items dropped; the count is also kept to a whole number within its range.
- **CSS Grid Generator**: area names that break the generated CSS are refused: `-1` (which `grid-area` reads as a line number), `auto`, `span` and the CSS-wide keywords.

### Tests

- `tests/audit-regressions.mjs` removes layers and items under a selected button and checks that the page logs no error, and checks the area names the grid generator accepts.

## [1.22.9] - 2026-12-12

Developer tools give exact answers: CSS specificity per selector, four-digit permission modes, Vixie cron day rules and URL tools that keep queries and fragments.

### Fixed

- **CSS Specificity** reads the selector instead of matching patterns: `:not()`, `:is()` and `:has()` count their most specific argument, `:where()` counts nothing, `:nth-child(… of S)` adds `S`, legacy `:before` and `:after` count as pseudo-elements, and `#top` inside `[href="#top"]` is not an ID. A selector list shows one line per selector instead of a sum.
- **Unix Permissions** accepts four-digit modes such as `4755` and `1777`, with setuid, setgid and sticky boxes shown as `s`, `S`, `t` and `T`.
- **Cron Assistant**: a day field that starts with `*` (such as `*/2`) counts as unrestricted when deciding how day of month and day of week combine, as in Vixie cron.
- **JSON to Markdown** escapes `|` in header names and reports invalid JSON in the page language. **Sitemap Generator** says which input it needs instead of the browser's English "Invalid URL".
- **Query String Parser** reads the query of a pasted full URL and copies repeated keys as a list in the JSON.
- **URL Builder** keeps a base URL's `?query` after the new path and its `#fragment`, and encodes the fragment.
- **Robots.txt Generator** writes `Disallow:` for a group with no paths, and choosing Custom now shows the agent name field.
- **Image Dimensions** shows its Clear All button once there are images.

### Changed

- Query String Parser, URL Builder and Robots.txt Generator use the current script style.

### Tests

- `tests/audit-regressions.mjs` covers each fix above in the browser.

## [1.22.8] - 2026-12-12

Docker Run to Compose keeps `$` and `$(pwd)` meaning the same in Compose, and the cURL Converter encodes queries and forms the way curl does.

### Fixed

- **Docker Run to Compose**: a `$` the shell keeps as text (`'p@ss$word'`, `\$x`) is written as `$$`, so Compose no longer replaces it with an environment variable (`p@ss$word` became `p@ss`). A bare `$HOME` still reads the environment, as it does in the shell.
- **Docker Run to Compose**: `$(pwd)`, `` `pwd` ``, `$PWD` and `${PWD}` at the start of a volume or mount source become `./`; `$(pwd)/html` was read as a named volume and refused by Compose. A note says when other `$(...)` cannot run. The other way, `$$` becomes a literal `$` and `$VAR` stays expandable.
- **cURL Converter**: `--url-query` values are encoded as curl encodes them (`a=b c` was sent with a raw space and `d=&` split the parameter); `+text` is sent as written. `--data-urlencode '=text'` no longer keeps the `=`, and spaces become `+` as in curl.
- **cURL Converter**: `-d @file` and `--data-binary @file` send the form Content-Type curl sends, and a note explains that curl strips line breaks from `-d @file`.
- **cURL Converter**: a JSON body becomes code only when that changes nothing, so numbers such as `12345678901234567890` or `1.0` are sent as typed. fetch code notes that GET and HEAD cannot carry a body.

### Tests

- `tests/audit-regressions.mjs` covers Compose dollars and paths both ways, curl query and form encoding, `-d @file` and JSON bodies. The output was also checked against real curl through a local echo server and against `docker compose config`.

## [1.22.7] - 2026-12-11

Minifiers and the SQL Formatter keep code working: `#!` lines, spaces beside form controls and PostgreSQL syntax.

### Fixed

- **JS Minifier**: the code after a `#!` line was joined onto it, which broke every script that starts with one; it now starts on its own line.
- **HTML Minifier**: `select`, `textarea`, `iframe`, `video`, `audio`, `canvas`, `picture` and `map` were treated as block elements, so `Name <select>` lost its visible space. They sit in the line of text and keep the space beside them.
- **SQL Formatter**: `# note` is read as a MySQL comment; PostgreSQL `$$ ... $$` and `$tag$ ... $tag$` bodies are kept as written; the operators `#>`, `#>>`, `#-`, `@>`, `<@`, `@@`, `?|` and `?&` are no longer split in two, which changed the query.

### Tests

- `tests/conversion-regressions.mjs` covers `#!` lines, spaces beside inline form controls, MySQL comments, dollar-quoted bodies and PostgreSQL operators.

## [1.22.6] - 2026-12-11

Text tools keep text in every script, treat plain-text replacements literally and accept empty input where it is valid.

### Fixed

- **Text Cleaner**: "Remove non-printable characters" deleted every character outside ASCII, including accented letters, non-Latin scripts, emoji and tabs. It now removes only control and format characters (NUL, ESC, BOM, zero-width space, soft hyphen) and keeps the joiners that emoji and some scripts need.
- **Find and Replace**: with "regex" off, the replacement is inserted as written; `$$`, `$&` and `$1` were still expanded.
- **Line Numbers**: a start of 0 became 1. Removing numbers no longer strips `2024-` from a line that starts with a date.
- **Slug Generator**: ß, ł, ø, æ, œ, đ and þ are spelled out instead of dropped; Cyrillic and Greek are transliterated; Arabic, Chinese, Japanese and other scripts keep their letters instead of giving an empty slug.
- **ASCII Table**: the "more characters" note counted UTF-16 units while the rows count characters. Code point lookup reads `0x`, `U+`, `0o` and `0b` prefixes as their base (with Hex chosen, `0b12` is a hex number) and refuses trailing text such as `12zz`.
- **Binary to Text**: a decoding error clears the previous output.
- **Hash Generator, HMAC Generator**: empty text and an empty message are valid input and get their hashes.
- **Markdown Preview**: underscores inside words (`my_var_name`) and `2 * 3 * 4` are no longer italics, and empty table cells keep their column.

### Changed

- Text Cleaner, Line Numbers, Slug Generator, ASCII Table and Hash Generator use the current script style.

### Tests

- `tests/audit-regressions.mjs` covers each fix above in the browser.

## [1.22.5] - 2026-12-11

The YAML parser behind YAML to JSON and Docker Run to Compose reads more real-world files correctly.

### Fixed

- **YAML to JSON, Docker Run to Compose**: an empty list entry (`-` or `- # note`) followed by another item was dropped and the next item was nested inside it; it is now `null`.
- An empty value in a flow mapping such as `{b: , c: 1}` is `null` instead of an empty string.
- A tab after the indentation inside a `|` or `>` block, as in a Makefile recipe in a CI file, is kept as text instead of being refused.
- Folded `>` blocks keep the line breaks around more-indented lines, and literal `|` blocks keep the spaces on whitespace-only lines.
- Quoted strings over several lines fold as the YAML spec describes: a string holding only a line break is a space, empty lines become line breaks, and a one-line string keeps its own trailing spaces.

### Tests

- `tests/conversion-regressions.mjs` covers empty list entries, empty flow values, tabs and blank lines in block scalars and quoted-string folding. Against the YAML test suite, 275 of 373 cases now give the expected result, up from 254.

## [1.22.4] - 2026-12-11

JSON tools keep JSON as it was written: big numbers, number spelling and key order no longer change.

### Fixed

- **JSON Formatter, JSON Minifier, JSON Sorter, JSON Diff, JSON to YAML and JSON to CSV** read JSON through the browser's `JSON.parse`, which rounds `12345678901234567890` to `12345678901234567000`, writes `1.0` as `1` and moves keys such as `"2"` in front of the others. They now keep every number's digits and every object's key order; the text is still checked by `JSON.parse`, so error messages are the same.
- **JSON Formatter**: Validate showed the previous output after the input changed; it now shows the current input in the last layout used.
- **JSON Minifier**: with "allow comments", removing trailing commas also changed strings (`"x,]"` became `"x]"`); only commas outside strings are removed now.
- **JSON Sorter**: Z to A left number-like keys first and ascending, and a `"__proto__"` key was dropped; both now sort and stay like any other key.
- **JSON Diff** reports a change in the last digit of a big number, treats `1.0` and `1` as the same number, and writes paths for keys with dots as `a["x.y"]`. A message in Turkish for identical values.
- **CSV to JSON**: a blank line between rows gave an object of empty strings; blank lines are skipped. Columns keep their order when a header is a number such as `2024`.
- **CSV to SQL**: a whole number past 2^53 in JSON input is kept as text instead of being rounded and overflowing `BIGINT`.

### Changed

- The new `assets/js/core/json-exact.js` reads and writes JSON without changing numbers or key order. JSON Diff and JSON Minifier use the current script style.

### Tests

- `tests/audit-regressions.mjs` checks big numbers, number spelling and key order through every JSON tool, the minifier's string-safe comma removal, the Z to A sort, Validate on new input, JSON Diff paths and CSV blank lines; `tests/conversion-regressions.mjs` loads the new helper.

## [1.22.3] - 2026-12-11

The first fixes from a tool-by-tool audit: a cURL command that could run more than curl, and random tools that froze the tab.

### Fixed

- **cURL Builder** quoted a single quote wrongly (`'\"'\"'`), so a URL, header or body containing `'` ended the quoting and the rest of the value ran as shell code when the command was pasted into a terminal. Values are now quoted the POSIX way (`'\''`). The body is sent with `--data-raw`, so a body that starts with `@` is sent as text instead of reading a local file, and a header line that is not `Name: value` is refused (curl reads `--header @file` as a file of headers). Its messages are now in Turkish on Turkish pages.
- **Random Number** froze the tab for a range wider than 4,294,967,296: the shared random helper looped forever. It now draws 53 random bits for wide ranges. A maximum of `0` is no longer read as 100, the default "0 decimal places" is no longer read as 2, decimals are drawn as whole steps (every value in the range is equally likely), a fractional minimum never gives a number below it, and the count stays between 1 and 1000.
- **Random String** froze the tab when a huge count was typed past the field's limit; the count now stays between 1 and 100. A custom character set keeps emoji and accented letters whole and counts each character once.
- **Random Color** froze the tab with a huge hue (the same helper); hue, saturation and lightness now stay within 0-360 and 0-100, and a minimum above its maximum is swapped.

### Changed

- Random Number, Random String and Random Color use the current script style (no inline styles, translated button labels).

### Tests

- `tests/audit-regressions.mjs` runs the cURL Builder output through `bash` and checks every argument, and covers the wide, negative and decimal ranges, the count limits and the colour ranges.

## [1.22.2] - 2026-12-11

The licence file now holds the standard Apache License 2.0 text, so GitHub recognises the licence.

### Fixed

- `LICENSE` had the Apache License 2.0 with some wording that differs from the official text: the definitions of "Work", "Contribution" and "Contributor" and the NOTICE clause in section 4(d) were reworded, and the appendix on how to apply the licence was missing. GitHub could not match it and showed the licence as "Other". The file is now the official text word for word, with the copyright line `Copyright 2024-2026 abel0x` in the appendix. The licence is still Apache License 2.0.
- The licence page (`/license/` and `/tr/license/`) shows the corrected text, since it is built from `LICENSE`.

## [1.22.1] - 2026-12-10

Turkish pages read Turkish all the way through: picture descriptions, file sizes, percents and the labels and messages that tools write as they run.

### Fixed

- Picture descriptions (`alt` text) are translated, both on the built Turkish pages and on pictures that scripts add. The previews in Base64 to Image Decoder, Image to Base64 Converter, Image Metadata Viewer and Video to GIF were described in English to screen readers. Decorative pictures (empty `alt`) stay empty. The two previews called "Preview" are now "Image preview", since the Turkish word for the button verb did not fit a picture.
- File sizes follow the page language: Turkish pages write `1,5 KB` and `690 bayt` instead of `1.5 KB` and `690 Bytes`. This covers every tool that shows a size, from the minifiers to the PDF, image and video tools.
- The minifiers and the SVG Optimizer write their savings percent the Turkish way (`%19,0`), and a file that grew no longer shows `NaN undefined` as its saving: the size keeps its minus sign.
- Turkish pages had English left in: the OKLCH and HWB copy buttons and fields in the Color Converter, the copy buttons of the Hash Generator, Timestamp Converter and UUID Generator, the JWT Decoder's signature panel, issue date, subject and "in 21 days", the HTTP Header Analyzer's notes, the CSS Specificity Calculator's result, the JSON Diff Tool's count, the Base32, binary and hex encode messages, the certificate, PEM/JWK and RSA messages, the Meta Tag Generator and Open Graph Tag Generator copy messages, the Legacy mark on MD5 and SHA-1, "just now", and the example text in the Markdown Previewer, HTML to Markdown, Cron Expression Assistant and Slug Generator fields.
- A label made from a template (`Copy ${label}`) never reached the page's Turkish pack, which only holds strings written out in full. The Hash Generator and Timestamp Converter now write each label in full.
- Built Turkish attributes keep line breaks and angle brackets escaped, as the English pages write them.

### Tests

- The i18n audit translates and restores `alt` text and leaves an empty one alone. The Turkish page suite compares `alt` text between the built page and the runtime, reports any it could translate, and checks Turkish sizes and percents (`0 bayt`, `1,5 KB`, `-2 KB`, `%19,0`).

## [1.22.0] - 2026-12-10

Two video tools: turn a part of a video or a screen recording into a GIF, and save frames of a video as images. Both work on the file in the browser, with no library and no upload.

### Added

- **Video to GIF:** open an MP4, WebM or (in Safari) MOV file or a Screen Recorder recording, choose the part by typing times or from the player, and set the width, frame rate (5 to 25 fps), playback speed (0.5× to 4×), number of colours (16 to 256), dithering and looping. The GIF encoder is written for the tool: one palette for the whole GIF by median cut over frames from across the part, optional Floyd-Steinberg dithering, LZW, and only the rectangle that changed from one frame to the next, with its unchanged pixels transparent, so screen recordings stay small. A frame like the one before only makes that one last longer. Up to 900 frames and 1280 pixels wide, with progress and a Stop button.
- **Video Frame Extractor:** save the frame the player is on, one frame every so many seconds, or a set number spread evenly over a part, at the video's size or smaller, as PNG, JPEG or WebP (where the browser writes it), one by one or all in a ZIP. PNG files keep only the picture: the identifying chunk Firefox adds to canvas images is left out. Up to 300 frames at a time.
- Both tools open a drawn sample clip whose corner block changes colour every second, and give MP4 recordings from Chrome's MediaRecorder their real length before opening them, so Firefox no longer shows them as a twentieth of a second long.

### Changed

- Shared code moved into `assets/js/core/`: `media.js` (typed times, a video opened to be sought frame by frame, the sample clip) and `png.js` (the PNG clean-up), used by the Audio Trimmer and the Image Redactor as well as the new tools.
- `_scripts/readme_images.sh` retakes the README screenshots that show the tool count; the README and CONTRIBUTING describe it.

### Fixed

- The tool-page suite counted controls and primary actions before every page had finished drawing, so its totals changed from run to run (the Country Time Zones meeting planner is drawn when the browser is idle). It now waits for that.
- A browser test run in Chromium could fail after passing, when the browser's helper processes were still writing to the throwaway profile as it was removed. Removal now retries.

### Tests

- A GIF reader written in the tests, apart from the encoder, decodes every frame the tool makes. The first frame must match the browser's own decoding pixel for pixel, and, where the browser has ImageDecoder, so must the frame count and the last frame. Every frame of the sample must show the colour of its second.
- The encoder is checked through many LZW table resets, a one-pixel GIF, palettes that keep few colours exactly, the changed rectangle and its transparency, merged frames, timing at 15 fps, speed, looping and dithering.
- Both tools are tried with a WebM recorded in the page, Chrome's MP4 recording, a sound-only file and a file that is not a video, in Firefox and Chromium. The frame extractor checks the time of every frame by its colour, the PNG chunks, the JPEG, WebP and size options, the player's own frame, the ZIP's names and contents, removal, limits and mistakes.

## [1.21.3] - 2026-12-10

MP4 screen recordings get a duration every browser and player can use, and the MP4 format says which sound it records.

### Fixed

- **Screen Recorder:** MP4 recordings from Chrome opened in Firefox as a video a twentieth of a second long that could not be sought. Chrome writes fragmented MP4 files whose tracks state the duration of their first few samples, though the movie box holds no samples at all, and Firefox believes it. Saving now sets those durations to 0, as the format intends, and writes the whole length into a movie extends header (`mehd`). As with WebM, only the start of the file is changed. The header is added only when no part of the file points at an absolute position, so files from other muxers are never broken.

### Changed

- **Screen Recorder:** the MP4 format names its sound: "MP4, H.264 + AAC" where the browser records AAC (Chrome on Windows and macOS, Safari), first as before, and "MP4, H.264 + Opus" where it records only Opus (Chrome on Linux), after the WebM formats, with a note that some players, such as QuickTime, cannot play that sound.
- The MP4 box reader moved into `assets/js/core/mp4.js`, shared by the Screen Recorder and the Audio Trimmer like the WebM reader.
- The build no longer looks for Turkish strings in the WebM and MP4 readers. Words from their comments, such as "Screen" and "Length", had been put into the Turkish pack every page loads; they are back in the packs of the tools that use them.

### Tests

- A 2.5-second MP4 made by Chromium's MediaRecorder is a fixture: fixed, it must play 2.5 s and seek in Firefox and Chromium alike, with its track durations zeroed and its length in `mehd`. Files whose fragments use absolute offsets or end in a fragment index, plain MP4 files and unreadable bytes are left as they were. In Chromium, an MP4 take recorded in the page plays with its length. The format order with AAC and with Opus only, and the Opus note, are checked.

## [1.21.2] - 2026-12-10

Fixes found in a second review of the Audio Trimmer's length check.

### Fixed

- **Audio Trimmer:** the memory check before opening a file now counts the file itself, which is read into memory whole before its sound is decoded. A 4 GB video with ten minutes of sound used to pass, as its sound alone is about 230 MB.
- **Audio Trimmer:** the length of a fragmented MP4, as MediaRecorder in Chrome writes it (and so the Screen Recorder's MP4 recordings), is now read from the movie extends header, or from where the last fragment ends. Before, such files stated 0 and were not checked at all, and a file with its first samples in the movie box was taken for only those seconds.
- **Audio Trimmer:** a WebM file without a stated duration, as MediaRecorder writes it, is measured by the time of its last Cluster.
- **Audio Trimmer:** a file whose length cannot be read is asked about from 256 MB, with a message that says so.

### Changed

- The Screen Recorder and the Audio Trimmer share one reader of WebM structure, `assets/js/core/ebml.js`, instead of a copy each. CONTRIBUTING describes the shared helpers and that each needs its place in the service worker's list.

### Tests

- New known answers: fragmented MP4 with sample durations, with the track's default durations, with a movie extends header, and with samples in the movie box; WebM measured by its last Cluster, past a stray Cluster ID; the file's size counted with ten minutes of sound; a large file of unknown length asked about, a smaller one not. The length estimates were also checked against ffprobe on real files from ffmpeg and on recordings made by Chromium and Firefox.

## [1.21.1] - 2026-12-10

Fixes found in a review of 1.21.0.

### Fixed

- **Screen Recorder:** a WebM recording was sometimes saved without its duration, so players could not seek in it, and nothing said so. To tell whether an index pointed into the file, the recorder searched the whole file for the 4-byte SeekHead and Cues IDs, and compressed video holds those bytes by chance: about 1 recording in 20 at 100 MB and 2 in 5 at 1 GB. It now walks the file's elements one by one up to the first Cluster, so only a real index counts. A recording that still cannot take a duration says so under it.
- **Screen Recorder:** saving no longer holds a recording in memory twice, on top of the recorded data. Only the first 64 KB are read and changed, and the saved file is made of that start and the rest of the recording as it was, so a 1 GB recording no longer needs 2 GB more at the moment it is saved.
- **Screen Recorder:** with both the tab or system sound and the microphone, the audio context that mixes them is made when Start is pressed and is resumed, instead of after the sharing and microphone prompts, where a browser can start it suspended and record silence.
- **Audio Trimmer:** a long file could crash the tab: an hour of stereo at 44.1 kHz takes 1.3 GB once decoded, and saving made two more copies. Saving and playing the result are now done part by part, so saving needs no copy of the audio and playing needs one. Before decoding, the length is read from the file's header (WAV, AIFF, FLAC, MP3, Ogg, MP4, MOV and WebM), and a file that would take more than 512 MB asks first. When decoding fails, the message now says the file may be too long for the memory the browser can use, instead of only blaming the format. Saving shows its progress, and a result over the 4 GB a WAV file can hold is refused with an explanation.
- **Audio Trimmer:** 32-bit float WAV files now have the 18-byte format chunk and the fact chunk the format asks of anything but PCM, so strict readers accept them.
- **Image Redactor:** choosing Pixels or Blur now shows, beside the controls, that pixelated or blurred text can often be read back and that text needs a solid box. The tool's description says the same instead of offering the three as equals.

### Tests

- The Firefox test profile allows audio without a click, as the Chromium run already did. Until now every tone a test made in Firefox was silent, so the recorder's sound was never really checked. Firefox also runs Web Audio only with an audio device, so CI now starts PulseAudio, whose null sink stands in for one.
- New known answers: a recording with the microphone and the tab's sound is decoded and must be audible, with the mixer made before the sharing prompt; index IDs inside video data, a SeekHead, and an element of unknown size before the first Cluster; a 6 MB recording patched by reading only its first 64 KB; header lengths of all eight formats; the long-file warning, its cancel and the failure message; the part-by-part render and the WAV saved in parts against the previous whole-file render, sample for sample; the float WAV header; the Redactor's warning for each style.

## [1.21.0] - 2026-12-10

Three tools for recording and editing: a Screen Recorder, an Audio Trimmer and an Image Redactor.

### Added

- **Screen Recorder:** records a screen, a window or a tab with getDisplayMedia, with the tab or system sound and the microphone mixed into one track where the browser shares them, at 15, 30 or 60 fps and three quality levels. MP4 (H.264) and WebM (VP9, VP8 or AV1) are offered as far as the browser can record them. A countdown, pause and resume, the time and size so far and a live preview come with it, and the browser's own Stop sharing button ends the recording too. Browsers leave the duration out of WebM recordings, so players could not seek in them; it is now written into the file. Recordings can be played, downloaded and deleted in the page, which asks before it is closed with a recording that was not downloaded.
- **Audio Trimmer:** opens MP3, WAV, M4A, AAC, OGG, Opus and FLAC files and the sound of MP4, MOV and WebM videos, and decodes them at the sample rate the file declares instead of the browser's own. A part is chosen on the waveform, with draggable edges, the arrow keys or typed times, and is kept or cut out, the rest joined with a 10 ms crossfade. Fades in and out, trimming silence below -50 dBFS, mixing down to mono and normalising the peak to -1 dBFS are optional; the selection and the result play in the page and are saved as 16-bit, 24-bit or 32-bit float WAV.
- **Image Redactor:** covers areas of a screenshot or photo, dragged on the image or added with the keyboard, with a solid box in any colour, pixels or a blur. Areas can be chosen, moved, resized, removed and undone. The image is saved as PNG, JPEG or WebP drawn again from the covered pixels, and the PNG keeps only the chunks that describe the picture, so no text, time, EXIF or browser chunk stays in it.

### Changed

- The Camera Test, Microphone Test, Speaker Test, Image Metadata Viewer and Image Converter link to the new tools.
- The privacy page describes the screen recorder.
- The Content Security Policy of every page allows media from `blob:` addresses that the page itself creates (`media-src 'self' blob:`), so a recording can be played back.

## [1.20.0] - 2026-12-09

Three more tools for checking a device: a Keyboard Test, a Touch Screen Test and Browser and Device Info.

### Added

- **Keyboard Test:** lights up every key on a diagram of an ANSI or ISO keyboard, full size or without the number pad, and counts the keys tested. Keys are matched by their place on the keyboard, so any language layout works, and each key shows what it types once pressed (Chrome and Edge know the labels in advance). The ISO layout is chosen for European languages and is switched to when the key beside the left Shift is pressed. "Most keys held at once" shows the rollover, so ghosting and six-key limits are easy to find. A second press of the same key within a chosen limit (30 ms by default) is flagged as possible chatter from a worn switch, and holding a key measures the system's repeat delay and rate. Keys that are not on the diagram are listed, an event log shows every press and release, and pressing Esc twice leaves the test area.
- **Touch Screen Test:** draws every finger, pen or mouse in its own colour and number, with every sample the browser coalesced, and shows how many touch points are down now, the most at once and how many the device reports. The report rate is measured from a steadily moving finger. A pen also shows its pressure, as a thicker line, and its tilt. The coverage grid fills each cell that is touched and shows the share of the screen reached, so a dead zone stays empty. The test can run full screen with an exit button.
- **Browser and Device Info:** shows what the browser reports, without asking for a permission: the browser, engine and version, languages and time zone, the system, processor, memory, pointer and battery, the display and its colour features, the graphics card through WebGL and WebGPU, the storage this site may use, the connection, and which video, audio and image formats the browser can play, show and record, with "smooth" and "power efficient" from Media Capabilities. Thirty-four web features are checked as well. The whole report can be copied or downloaded as text.

### Changed

- The Mouse Test, Screen Test, Gamepad Tester, Keyboard Event Inspector and User Agent Parser link to the new tools.
- The privacy page describes the three new tools.

## [1.19.1] - 2026-12-09

Fixes found in a review of 1.19.0.

### Fixed

- **Regex Tester:** an error thrown while a pattern ran (such as a replacement too long for a string, "Invalid string length") turned off the half-second limit until the page was reloaded, so a later pattern like `(a+)+$` could freeze the tab again. The background worker now reports every error itself and the page shows it, and the page only runs patterns itself when the worker cannot load at all. The page also highlights at most the first 5,000 matches and says so, because drawing a million highlights froze the tab even though matching no longer did.
- **Long runs of dots or other ligature characters:** text boxes drew JetBrains Mono's ligatures, and shaping a long run of them (32,000 dots took 4.5 seconds) froze the page. Text boxes now show text exactly as typed, without ligatures (`=>` stays two characters), and the Regex Tester's highlights stay lined up with it.
- **Screen Test:** the canvas size came from the window width rounded to whole CSS pixels. At 150% scaling a 2560-pixel screen is 1706.67 CSS pixels wide, so the canvas had 2561 pixels and was squeezed into 2560, which drew moiré into the sharpness pattern on a screen without any fault. The canvas now takes the exact device-pixel size from the browser where it reports one (Chrome, Firefox).
- **Updates:** a page or file the browser had fetched again while browsing lost its content hash in the offline cache and was downloaded again at the next release. It keeps the hash when its content still matches the release. The last tool page and the last tool script in the offline list were never given a hash, because they share a line with the end of the generated list; now they are. An update that changes one file now downloads only that file and the service worker.
- **Speaker Test:** the looping pink noise dipped to half its level every three seconds; the loop now crossfades into its start. The burst, phase and tone sounds start a moment ahead, like the others, so they cannot click when the scheduled time has already passed, and switching the tone to another channel fades out and back in instead of cutting the sound.
- **Camera Test and Microphone Test:** when the start was cancelled because the tab was hidden during the permission prompt, nothing said so. The page now explains it and how to try again.

## [1.19.0] - 2026-12-09

Three more tools for testing devices: a Screen Test, a Mouse Test and a Speaker Test.

### Added

- **Screen Test:** shows what the browser reports about the display (screen size in CSS and device pixels, pixel ratio, window size, aspect ratio, colour depth, colour gamut, HDR, orientation and touch points) and measures its refresh rate from animation frames. Twelve full-screen test patterns follow, changed with a click, the arrow keys or Space: black, white, red, green and blue for dead and stuck pixels and backlight bleed, mid grey for uniformity, grey and colour gradients for banding, black and white level steps, a geometry grid with circles and an edge frame for stretching and overscan, one-device-pixel lines and checks for sharpness, and a moving block for ghosting.
- **Mouse Test:** lights up the left, right, middle, back and forward buttons on a diagram and counts the presses of each. Two presses of the same button closer than a chosen limit (80 ms by default) are flagged as a possible double-click fault, the sign of a worn switch. The wheel counts its steps in each direction and flags a step that jumps the wrong way, and the polling rate is measured from the timestamps of every movement the browser receives. Clicks per second, the shortest gap per button and an event log are shown as well. Right and middle clicks do nothing else inside the test area, and the side buttons are stopped from going back a page where the browser allows it.
- **Speaker Test:** plays pink noise on the left, the right or both, or left and right in turn with the matching speaker lit, and plays it in phase and out of phase to check the wiring. A logarithmic sweep runs from 20 Hz up to 20 kHz with the current frequency shown, so it can be stopped where the sound fades. The tone generator plays a sine, square, triangle or sawtooth tone at any frequency from 20 Hz to 20 kHz on either or both channels, shows the nearest musical note in cents and saves ten seconds of the tone as a 16-bit stereo WAV file. A volume control and a warning keep the first sound quiet, and every sound stops when the page is hidden.

### Changed

- The Camera Test, Microphone Test and Gamepad Tester link to the new device tests.
- **Smaller updates:** the service worker keeps a content hash of every file it stores offline, so a new release downloads only the files that changed instead of all of them again (about 5.5 MB before).
- **Lighter 404 page:** it loads a 55 KB Turkish pack of its own instead of both whole dictionaries (337 KB), and the 270 KB source dictionary is no longer stored offline. The command palette on the 404 page still shows Turkish tool names.
- **Regex Tester:** the pattern runs in a background worker and is stopped after half a second, so a pattern that backtracks without end, such as `(a+)+$`, can no longer freeze the tab. A message explains why it stopped.

### Fixed

- **Camera Test and Microphone Test:** if the tab was hidden while the browser was still asking for permission, the camera or microphone could start in the background and stay on. It is now turned off at once.
- **Microphone Test:** stopping the microphone during a recording hid the finished recording; it is now kept and can be played and saved.
- **Gamepad Tester:** an analog trigger held near the middle no longer fills the log with presses and releases (it presses above 55% and lets go below 45%); the stick range of square gates no longer runs off the plot; and the controller details are updated in place instead of being rebuilt seven times a second, so they can be selected and copied.
- **Release script:** checks every README screenshot that shows the tool count, not just one of them.

### Security

- Pages shown inside another site's frame hide themselves and offer a link that opens them in their own tab, to prevent clickjacking (GitHub Pages cannot send a `frame-ancestors` header).

### Tests

- Lifecycle checks: the tab hidden while the camera or microphone permission is pending, stopping during a recording, trigger hysteresis, details updated in place, and a runaway regex stopped while the page keeps responding. Chromium runs the tests with autoplay allowed so a test's own audio can play.
- Known-answer checks for the three tools: refresh rates from frame intervals with dropped frames, aspect ratios, colour gamuts and the full-screen pattern stage with its keys, focus and closing; mouse presses and double-click faults, wheel steps that jump back, polling rates and clicks per second; and tones rendered offline (a 1 kHz sine at -6 dBFS on the left channel only), note names, the logarithmic slider, the sweep, one sound at a time, and the WAV encoder read back with Python's wave module.

## [1.18.0] - 2026-12-09

Three new tools for testing devices: a Camera Test, a Microphone Test and a Gamepad Tester.

### Added

- **Camera Test:** starts a webcam (any camera the browser lists) and shows its live preview, mirrored or not, with a thirds grid and full screen. The resolution (up to 4K) and frame rate can be asked for, and the page shows what the camera actually delivers: resolution and its common name, aspect ratio, megapixels, the reported frame rate and one measured from the frames shown, and the largest size and highest frame rate the camera offers. Test photos are taken at the delivered resolution and download as PNG. The camera turns off when it is stopped, the tab is hidden or the page is left.
- **Microphone Test:** starts a microphone (any input the browser lists) and shows its level in dBFS on a meter with peak hold and a clipping warning, a live waveform or frequency spectrum, and the settings the browser applied (sample rate, channels, latency). Echo cancellation, noise suppression and automatic gain can be switched off to hear the microphone as it is. Five seconds can be recorded, played back and saved as a 16-bit WAV file. Nothing is played through the speakers while testing, so there is no feedback.
- **Gamepad Tester:** reads USB and Bluetooth game controllers with the Gamepad API. A diagram in the W3C standard layout lights up each button and fills the analog triggers, a list shows every button and axis with its value (raw buttons and axes for controllers without the standard mapping), and the page keeps count of the buttons tested so far. Plots of both sticks show their resting distance (drift), the range drawn around the edge and a dead zone to try. Vibration can be tested where the browser supports it, and a log records connections and every press and release. Several controllers can be connected at once.

### Changed

- **Privacy page:** now explains when the camera and microphone tests turn a device on and off, that video, sound, photos and recordings never leave the page unless you download them, and how game controllers are read.

### Fixed

- **Image Colour Picker:** palette shares now follow the page language's percent format, so the Turkish page shows "%10" instead of "10%".

### Tests

- Known-answer checks for the three tools: the camera flow with a canvas stream standing in for a webcam (asked constraints, delivered resolution, photo, stop) and its aspect ratios, resolution names and errors; levels in dBFS against a Python calculation, the meter, and a 16-bit stereo WAV read back with Python's wave module; and a simulated controller for the diagram, log, tested buttons, details and disconnection, with gamepad ids as Chrome and Firefox write them, dead zones and stick directions. Outside the suite, both device pages were run in Chromium with its fake camera and microphone.

## [1.17.0] - 2026-12-09

Three new tools: a Colour Blindness Simulator, a Markdown Table Generator and an Image Colour Picker.

### Added

- **Colour Blindness Simulator:** shows a dropped, pasted or chosen image beside the way people with protanopia, deuteranopia, tritanopia and achromatopsia see it, all four at once or one at a time. Below full severity it shows the milder anomalous forms (protanomaly, deuteranomaly, tritanomaly). A list of colours (HEX or rgb()) is shown as each type sees it, and each simulated image downloads as a PNG at full size. The simulation follows Machado, Oliveira and Fernandes (2009) in linear RGB. Settings and colours can be shared as a link, and three samples show a chart, traffic light colours and status messages.
- **Markdown Table Generator:** edits a table in a grid (add, remove and swap rows and columns; Enter moves down and adds a row) or imports one pasted or opened from a file: cells copied from Excel or Google Sheets, CSV with comma, semicolon or quoted fields, a Markdown table (alignment kept, pipes in code spans left alone) or an HTML table. Each column can be aligned. The output is GitHub Flavored Markdown with the columns lined up, counting wide East Asian characters and emoji as two, or compact Markdown, or HTML, with a preview, Copy and Download.
- **Image Colour Picker:** picks a pixel, or the average of 3 × 3 to 11 × 11 pixels, from an image by pointing with a magnifier or by moving a crosshair with the arrow keys, and shows it as HEX, RGB, HSL and OKLCH (with alpha where the pixel has it). Picks are kept in a list, and the image's main colours are found by median cut, with their share of the image, to copy as CSS variables. Where the browser offers EyeDropper (Chrome and Edge), a colour can be picked from anywhere on the screen.

### Tests

- Known-answer checks for the three tools: simulated colours against the colorspacious library at full severity and between the table's steps, the colour table, downloads and file errors; Markdown output with alignment, escaped pipes, line breaks and wide characters, CSV, spreadsheet, Markdown and HTML imports, and grid editing; picked pixels by pointer and keyboard, colour formats (OKLCH against published values), averages and median cut shares. Outside the suite, 612 simulated colours matched colorspacious exactly.

## [1.16.0] - 2026-12-09

Three new tools: a Barcode Generator, a Cubic-Bezier Editor and a Keyboard Event Inspector.

### Added

- **Barcode Generator:** makes EAN-13, UPC-A, EAN-8, Code 128 and Code 39 barcodes. EAN and UPC numbers can be typed without their check digit, which is then added, or with it, which is then checked; Code 128 takes any ASCII text and picks the shortest mix of its A, B and C code sets; Code 39 can add a mod 43 check character. Bar width and height can be set and the text under the bars shown or hidden. The bars are laid out in whole modules, so the PNG stays sharp and the SVG scales cleanly. The settings can be shared as a link, and three samples show a product, a shipping label and a badge.
- **Cubic-Bezier Editor:** shapes a CSS `cubic-bezier()` timing function by dragging its two control points, typing them or pasting a value from a stylesheet (a CSS keyword or four numbers work too). Eleven presets cover the CSS keywords and common curves such as out-back and in-out-expo, and the value says when it matches one. The preview plays the curve beside a CSS keyword to compare with, at a chosen duration. x1 and x2 are kept between 0 and 1, as CSS requires.
- **Keyboard Event Inspector:** shows what the browser reports for each key press (`key`, `code`, `keyCode`, `which`, location, Ctrl, Shift, Alt and Meta, repeat, IME composition, Caps Lock and Num Lock), keeps a log of keydown and, if wanted, keyup events, and writes a condition for a keydown handler that matches by `key` or by `code`. While the field has focus the site's own shortcuts stay out of the way, and the browser's action for a key can be stopped; Tab always moves focus on.

### Tests

- Known-answer checks for the three tools: Code 128 values worked out from the standard's tables, EAN-13, UPC-A, EAN-8 and Code 39 check characters, file names and errors; parsing, presets, dragging and the curve's values against an independent high-precision calculation; and conditions, location, keyup, the stopped browser action and the site's shortcuts for the inspector. Outside the suite, 186 barcodes of every type and the PNGs the page downloads were read back by the zbar barcode reader.

## [1.15.0] - 2026-12-09

Three new tools: a cURL Converter, String Escape and a .gitignore Generator.

### Added

- **cURL Converter:** turns a curl command into JavaScript `fetch`, Python `requests`, Go `net/http` or PHP cURL code. The command is read the way bash reads it (single and double quotes, `$'...'` strings, lines ending in a backslash, comments), so a command copied from the browser's developer tools with "Copy as cURL (bash)" works as it is. Methods, headers, `-d` and its variants, `--json`, `-F` form fields and file uploads, `-u`, cookies, `-L`, `-k`, `-m`, `--connect-timeout`, `--compressed` and `-x` are converted; what a language cannot express, or what the command does beyond the request (saving to a file, retries, client certificates), is listed under the code instead of being dropped without a word. The code can be copied or saved as `request.js`, `request.py`, `main.go` or `request.php`, and three samples show a JSON API call, a file upload and a request copied from the browser.
- **String Escape:** escapes text for a JSON, JavaScript, Python, Java or C# string literal, a SQL string or a regular expression, and unescapes it back. Each language uses its own escapes: Java writes control characters in octal because it reads `\u` before compiling, C# also escapes the line separators it would end a line at, SQL doubles single quotes, and a regular expression escapes only the characters that mean something in a pattern, so the text matches itself with or without the `u` and `v` flags. Characters beyond ASCII can be kept or escaped. Unescaping gives the line and column of an escape the language does not have.
- **.gitignore Generator:** builds a `.gitignore` from GitHub's templates for 81 languages, frameworks, tools, editors and operating systems, picked by clicking or by searching and pressing Enter. Templates are added in the order they are picked, a pattern an earlier template already has is left out (unless a `!` negation came between, where repeating it changes what Git ignores), comments can be kept or left out and your own rules are added at the end. The templates are a copy of github/gitignore (CC0) at a pinned commit, generated by `_scripts/gitignore_templates.py`. The result is downloaded as `gitignore.txt`, since browsers do not save a file whose name starts with a dot.

### Fixed

- **Home page:** the category tabs are closer together, so the Turkish tabs stay on one line at 1280 pixels now that Encoding has 10 tools.

### Tests

- Known-answer checks for the three tools: each target language of the cURL Converter with notes and errors, every String Escape format in both directions, and the .gitignore Generator's header, search, Enter, repeated patterns, comments and Clear. Outside the suite, the converter's output was compiled with Python, Node.js, gofmt and go vet, String Escape's output was read back by Python, javac and the C# compiler, and the .gitignore Generator's repeated-pattern removal was compared with `git check-ignore` on 4,440 paths.

## [1.14.1] - 2026-12-09

Up-to-date screenshots and tool counts.

### Fixed

- **README screenshots:** the home page, category, tool finder, theme and phone screenshots still showed 121 or 129 tools and the categories before Data and CSS & Color had their own tabs. All seven were retaken from the current site, with 130 tools and the Code Beautifier in "New in Toolkit".
- **Repository description:** the GitHub description now says 130 tools and mentions the code beautifier.
- **Docs:** the known-answer test is described as covering 85 tools (it said 75), and CONTRIBUTING gives 21 expansion tools (it said 22).

### Changed

- **Release check:** `_scripts/release.sh` now stops before committing when the GitHub repository description does not start with the tool count, or when the count changed since the last release but the README screenshots that show it were not retaken. CONTRIBUTING describes how the `Theme` and `Mobile` screenshots are put together.

## [1.14.0] - 2026-12-09

A Code Beautifier for HTML, CSS and JavaScript.

### Added

- **Code Beautifier:** formats HTML, CSS and JavaScript with clean indentation. The language is detected from the code (a tag means HTML, a CSS rule or at-rule means CSS, anything else is JavaScript) or chosen by hand, and the indent (2 or 4 spaces, or tabs), line length (no limit, 80 or 120 characters) and blank lines kept in a row (up to 2, up to 1 or none) can be set. Only whitespace and line breaks change: HTML keeps the content of `pre` and `textarea` as it is and indents inline styles and scripts, and JavaScript keeps the language's line rules. The result can be copied or saved as `formatted.html`, `.css` or `.js`, files can be opened or dropped, the input can be shared as a link, and three samples show a minified page, stylesheet and script. Formatting uses js-beautify 2.0.3 (MIT), self-hosted in `assets/js/vendor/` and cached for offline use.

### Changed

- **Vendor audit:** the monthly check now runs `_scripts/vendor_audit.mjs`. It still fails on any advisory for a pinned library or the code it ships; advisories reached only through dependencies that `_data/vendor.json` lists under `_notShipped` (code a package uses outside the published file, such as js-beautify's command line) are reported as notices.
- **MIME Lookup and HTTP Status:** their styles use the shared monospace font token and the muted text colour, and the decorative arrow in MIME Lookup is hidden from screen readers.

### Fixed

- **Stylesheet cleanup:** four colour fallbacks that referred to themselves and an unused HTTP Status rule were removed.

### Tests

- Known-answer checks for the Code Beautifier cover each language, detection after a leading comment, tabs, blank lines, line length, a chosen language and the saved file name.

## [1.13.0] - 2026-12-09

A second theme: Midnight, a deep blue beside the default Graphite.

![The Toolkit home page split in two: Graphite on the left, Midnight on the right](https://raw.githubusercontent.com/abel0x/toolkit/main/assets/images/Theme.webp)

### Added

- **Midnight theme:** a dark blue theme with slate text and borders, alongside Graphite, which stays the default. A button in the header switches them; its icon shows the theme in use (a stone for Graphite, a moon for Midnight) and its name says it ("Theme: Graphite", "Tema: Grafit"). The choice is kept in this browser as `toolkit-theme`, only while Midnight is on, and other open tabs follow it. A small script in every page's `<head>` applies it before the stylesheets load, so a page never flashes in the other theme, and the browser bar colour follows it.

### Changed

- **Colour tokens:** every translucent white and black in the stylesheets is now drawn from two tokens, `--tint` and `--shade`, and toasts and menus mix their colour with the surface, so one block of tokens restyles the whole site. Colours a few tools set from JavaScript use the tokens too, and references to tokens that did not exist now point at real ones.
- **Privacy page:** lists `toolkit-theme`.
- **Header on the smallest phones:** below 360 px wide the logo stands without the word "Toolkit", so it never touches the header buttons; the link keeps its name.

### Fixed

- **Checkboxes:** the tick of a checked box was white on a light grey box and could hardly be seen; it now uses the accent text colour.
- **Faint text:** table headings in Image Dimensions and Image Metadata, and the "No parameters" notes in URL Parser and Query String, used a fixed translucent white; they now use the muted text colour, which meets the 4.5:1 contrast minimum in both themes.

### Tests

- A new theme suite checks that all 265 pages load the theme script before their stylesheets, and in Firefox that the switch persists across reloads and tool, Turkish and 404 pages, follows other tabs, updates the icon, name and browser bar colour, and fits a 320 px header.
- The axe audit also runs every English page and every interactive state in Midnight; the contrast audit checks the text, status and button colours of both themes against the page and card backgrounds.

## [1.12.1] - 2026-12-07

The home page remembers the tools you used.

### Added

- **Recently used:** once you have opened a tool, the "New in Toolkit" row on the home page gets two tabs, "Recently used" (shown first) and "New in Toolkit". The recent tab lists the last eight tools you opened, in the page language, and "Clear" deletes the list. It reads the same list the tool finder (Ctrl/Cmd + K) already kept in this browser, so nothing new is stored; the finder now keeps eight tools instead of five. The tabs work with the arrow keys, Home and End, and a page brought back with the Back button shows the latest list.

### Changed

- **Privacy page:** the entry for the recent-tools list names the home page tab and both ways to clear it; the Turkish text now names the finder's button correctly.

### Tests

- The home page test checks the tabs, their order and language, keyboard use, the eight-tool limit, unknown and broken entries, and Clear; the axe audit checks the recent tab in English and Turkish.

## [1.12.0] - 2026-12-07

Eight new developer tools: JSON to code in six languages, a docker run and Compose converter, and a semver calculator.

### Added

- **JSON to Go, Rust, Python, Java, C# and Kotlin:** turn a JSON sample into Go structs, serde structs, dataclasses, Pydantic models or TypedDicts, Java records or classes (Jackson or Lombok), C# classes or records (System.Text.Json or Newtonsoft) and Kotlin data classes (kotlinx.serialization, Gson or Moshi). Every item of an array is read, so a key that some objects lack becomes optional, a null makes a field nullable, whole and decimal numbers merge into a decimal type, and objects with the same keys share one type. Keys that are not valid names (`user-name`, `2fa`, `class`, `çay`) get a safe name and a rename annotation. The output was compiled with Go, Rust and serde, Python with mypy and Pydantic, Java with Jackson, Kotlin with kotlinx.serialization, and TypeScript with `tsc --strict`, then used to read the samples back.
- **Docker Run to Compose:** turn one or more docker run commands into a compose.yaml file, or a Compose file back into docker run commands. Quotes, backslash line breaks and every docker run option are read by name; options without a Compose key are listed instead of dropped. Going back, the commands follow the `depends_on` order and share a network on which each service answers to its name, as they do under Compose.
- **Semver Calculator:** see which versions an npm range such as `^1.2.0` or `~1.4 || 2.x` accepts and what it means in plain comparators, compare two versions with the rule that decides, and list the next major, minor, patch and pre-release versions. Ranges, pre-release rules and increments match node-semver, checked against it on more than 30,000 cases.

### Changed

- **JSON to TypeScript** is now a full tool page on the same engine as the new languages: optional and nullable fields across array items, `interface` or `type`, exported or not, and a note when a whole number is too large for a JavaScript number.
- **Example starters:** "Try a sample" now also appears on Subnet Calculator, JSONPath Tester, JSON Schema Generator, JWT Signer, HTML to Markdown, CSV / JSON to SQL, TOML / JSON Converter and Dotenv Checker, whose samples had no button.
- **Downloads** can take their file name from the page (`data-save-as`), so a Java download is named after its public class and the Docker converter saves `compose.yaml` or `docker-run.sh`.
- **Plain punctuation** throughout the site, titles ("Name | Toolkit") and documentation; the site audit now fails on em or en dashes and box-drawing rules in tracked files.

### Tests

- Known-answer checks for all eight new tools and the reworked JSON to TypeScript page (renames, optional fields, pointers, Jackson getter names, depends_on order, caret ranges on 0.x, pre-release ordering and increments).

## [1.11.2] - 2026-11-15

Two new categories split up the crowded Dev Tools tab, ready for the next tools.

### Changed

- **Categories:** Dev Tools held 36 of the 121 tools. JSON, CSV, YAML, XML, TOML and SQL tools now have their own **Data** tab (19 tools), and the CSS and colour tools, from Box Shadow to Color Contrast and the CSS Unit Converter, a **CSS & Color** tab (12). Dev Tools keeps 13, Generators 7 and Converters 9. Tool addresses do not change; breadcrumbs, “All … tools” links and Turkish names follow the new categories.
- **Home page:** the category tabs are generated from the catalogue's category table, and every card takes its category from it. On wider screens all tabs stay in view, wrapping onto a second line when they do not fit, instead of scrolling out of sight; on phones, a category opened from a link scrolls its tab into view.
- **`_scripts/new_tool.py`** requires the `added` release, so every new tool appears in the “New in Toolkit” row, and takes the breadcrumb label from the category table.

### Tests

- The home page test checks that no category tab is cut off at 1024 px, that both languages fit on one line at full width, and that there is one tab per category.

## [1.11.1] - 2026-11-15

A "New in Toolkit" row on the home page, a faster Country Time Zones page, and maintenance work.

### Added

- **Home page:** a "New in Toolkit" row with the eight most recently added tools, generated from the release each tool first shipped in (`added` in `_data/tools.json`).
- **Maintainer scripts** in `_scripts/`: `test_all.sh` runs every CI suite with one verdict; `new_tool.py`, `add_translations.py` and `set_description.py` add a tool, its Turkish strings and descriptions; `release_notes.py` and `release.sh` prepare and publish a release; `screenshot.mjs` captures pages in Firefox.
- **Vendor audit:** a monthly workflow checks the pinned library versions in `_data/vendor.json` against the GitHub Advisory Database and reports newer releases; the site audit checks they match the vendor README.

### Changed

- **Country Time Zones:** about four times less script work on load (cached date formatters and country names, a faster search for the next clock change, and the same-offset list and meeting planner drawn when the browser is idle).
- **README:** new screenshots of the current design, an updated privacy table, test descriptions and project layout; CONTRIBUTING documents the maintainer scripts and the `added` field.

### Tests

- The tool-vectors suite waits for the meeting planner before checking it.
- The QR generator suite sets English again before its wide-screen check, so a Turkish preference left by the phone checks can no longer redirect that page.

## [1.11.0] - 2026-11-15

Two new PDF tools bring the catalogue to 121, and eight of the recent tools grow.

### Added

- **Images to PDF**: JPG, PNG, WebP and other images into one PDF, one per page, on A4, Letter or pages the size of each image, with margins; photos are drawn upright (EXIF orientation) and the order can be dragged.
- **PDF to Images**: every page, or chosen pages, as PNG or JPEG at 72, 150 or 300 DPI, one by one or as a ZIP. It uses the self-hosted pdf.js, so PDFs locked by an owner password work here too.
- **Country Time Zones:** a meeting planner. Pick time zones and a day to see every zone's hours side by side (working, early or late, night) and the hours that are working hours everywhere.
- **IP Subnet Calculator:** a VLSM planner that carves subnets for given host counts out of an IPv4 network, largest first, and lists what is left.
- **CSV / JSON to SQL:** updates or skips existing rows by a key column (`ON CONFLICT` for PostgreSQL and SQLite, `ON DUPLICATE KEY UPDATE` or `INSERT IGNORE` for MySQL, `MERGE` for SQL Server), a primary key in the CREATE TABLE, and a type per column that can be changed by hand.
- **PDF Page Editor:** page numbers (three places, three styles) and a diagonal watermark on every saved page, upright whatever the page's rotation, in any language.
- **Box Shadow, Border Radius, Flexbox and Grid:** Tailwind CSS output next to the CSS, and text-shadow in the Box Shadow Generator.
- **Image Converter:** the crop area works from the keyboard (arrows move it, Shift resizes, Alt for single pixels).
- **PDF Merger:** reorder files by dragging their handle.

### Fixed

- **PDF to Images** closes pdf.js through its loading task (found by the new tests; pdf.js 6 documents have no `destroy`).

### Tests

- Known answers for every addition, including meeting hours across Istanbul, London and New York, a VLSM plan, the four upsert syntaxes, and page numbers and a watermark checked by drawing the saved pages with pdf.js, also on a turned page; the PDF tools also in Chromium.

## [1.10.0] - 2026-11-15

New abilities for six of the new tools, and share links for two older ones.

### Added

- **Dotenv Checker:** export the variables as JSON, shell `export` lines (single-quoted), a Docker `--env-file` (values with line breaks are left out with a note, as Docker cannot read them), a Docker Compose `environment` block (`$` written as `$$`) or a Kubernetes Secret, each downloaded under a fitting file name.
- **IP Subnet Calculator:** summarise a list of networks, addresses and ranges into the fewest CIDR blocks; overlapping and touching ones merge, and bad lines are reported with their line number.
- **JWT Signer:** an optional key ID (`kid`), a one-click `nbf`, the generated public key as a JWKS (with an RFC 7638 thumbprint as the default `kid`), and "Check it in the JWT Decoder", which opens the decoder with the token only.
- **JSON Schema Generator:** optional enums for strings with a few repeated values (null is listed for nullable ones), optional minimum and maximum for numbers, and a link that opens the JSON Validator with the first sample and the schema.
- **Flexbox Playground:** ready layouts: center, navigation bar, row of cards, sidebar and content, vertical stack.
- **CSS Grid Generator:** draw named areas by clicking cells; rows can be added and removed, and the areas text follows.
- **HTML to Markdown:** `<sup>`, `<sub>`, `<u>`, `<mark>` and `<ins>` are kept as inline HTML, and line breaks in table cells as `<br>`.
- **JWT Decoder** and **JSON Validator** accept share links, so tools can hand a token or a schema over. Links carry their input in the fragment, which never reaches a server; the signer's link never carries a secret.

### Tests

- Known answers for every addition, including the RFC 7638 example thumbprint and a JWT Decoder opened from a share link.

## [1.9.2] - 2026-11-15

Fixes and speed-ups for the new tools, after measuring them with large inputs.

### Fixed

- **PDF Page Editor:** opening another PDF while page previews were being drawn left the old file's previews in memory and never previewed the new one. A preview run now stops as soon as another file is opened. A file that fails to open no longer replaces the bytes of the one on screen.
- **Image Converter:** Safari on iPhone and iPad cannot draw canvases above about 16.7 megapixels and returns blank ones. Larger images are now tried at full size and, where the browser cannot draw them, worked on at the largest size it can, with a note saying so; an output that is too large is refused with the largest size that would work.
- **PDF Merger and PDF Page Editor:** encrypted PDFs that open without a password but carry an owner password (common for statements and official documents) now get an explanation and a way out: print them to a new PDF first.

### Changed

- **PDF Page Editor:** page previews update one sheet at a time instead of redrawing the whole grid; 500 pages now take about half as long.
- **JSONPath Tester, JSON Schema Generator, CSV / JSON to SQL and HTML to Markdown:** the parsed input is kept while queries, table names and options change, and inputs over 200 KB are processed after a pause in typing. With a 3.8 MB document a keystroke in the JSONPath query now blocks the page for about 1 ms instead of 73 ms; typing a table name over 50,000 CSV rows no longer re-reads them.

### Tests

- Known answers for opening a second PDF during previews, an owner-password PDF, a browser with a canvas limit (simulated), and large CSV input that waits for a pause.

## [1.9.1] - 2026-11-15

Page previews in the PDF Page Editor, and up-to-date descriptions.

### Added

- **Page previews in the PDF Page Editor**, on request: "Show page previews" draws every page with pdf.js 6.5.438 (Apache-2.0, self-hosted and pinned). pdf.js is downloaded only when previews are asked for, is not part of the install-time cache, and is kept by the service worker after its first use, so previews then work offline too. Previews turn with the pages.

### Changed

- The home page, its Turkish twin and the web app manifest describe the current catalogue (images, PDFs, CSS generators and more); the manifest's tool count is now kept in step by `build.py --tool-count`.
- README: what the project covers, and the pdf.js note among the self-hosted libraries.

### Tests

- Known answers for the previews in Firefox and Chromium: pdf.js is not fetched before it is asked for, every page is drawn (checked by pixel), previews turn with the page and no warning is shown. The test servers serve `.mjs` files as JavaScript.

## [1.9.0] - 2026-11-15

Fifteen new tools bring the catalogue to 119.

### Added

- **IP Subnet Calculator**: IPv4 and IPv6 networks from CIDR or a mask (network, broadcast, wildcard, usable hosts, address type, reverse DNS zone), splitting into smaller networks, address ranges to CIDR blocks, and an "is this address inside?" check.
- **JSONPath Tester**: JSONPath as standardised in RFC 9535, including filters and the length(), count(), match(), search() and value() functions; values, normalized paths or both.
- **JSON Schema Generator**: draft 2020-12 or draft-07 schemas from one or several samples, with merged array items, nullable values, required keys and formats.
- **JWT Signer**: HS256/384/512, RS*, PS*, ES* and EdDSA tokens from a secret or a PKCS #8 / JWK private key, iat and exp in one click, and test key pairs.
- **HTML to Markdown**: CommonMark with GitHub tables, task lists and fenced code; formatted text pasted from a page or a document arrives as HTML.
- **CSV / JSON to SQL**: INSERT statements and a CREATE TABLE with inferred types for PostgreSQL, MySQL, SQLite and SQL Server, with batching, NULLs and transactions.
- **TOML / JSON Converter**: TOML 1.0 both ways, checked against the official toml-test suite (all valid and invalid TOML 1.0 cases a browser can see), 64-bit integers and dates kept.
- **Dotenv Checker**: reads .env files as dotenv does and flags what breaks shells, Docker and Compose; compares with .env.example; values hidden by default.
- **Box Shadow Generator**, **Border Radius Generator** (with organic blobs), **Flexbox Playground** and **CSS Grid Generator** (named areas checked for mistakes).
- **Image Converter**: PNG, JPEG, WebP and (where the browser can encode it) AVIF; SVG to PNG at any size; cropping by dragging or by numbers with common ratios; rotate, flip and exact resizing.
- **PDF Merger** and **PDF Page Editor**: merge PDFs with page ranges; rotate, delete, reorder, extract and split pages (single pages, every N pages or ranges, as a ZIP). They use a self-hosted, pinned copy of pdf-lib 1.17.1 (MIT).

### Changed

- Example starters can set checkboxes.

### Tests

- Known answers for every new tool, including RFC 9535 and RFC 5952 examples, signatures verified with Web Crypto and Node's crypto, pixel checks of converted images and page-by-page checks of generated PDFs; `VECTORS_ONLY` runs the known answers of chosen tools.

## [1.8.10] - 2026-11-15

A new tool, Port Reference, brings the catalogue to 104 tools.

### Added

- **Port Reference** (Dev Tools): about 130 common ports and the services behind them (SSH, DNS, mail, databases, VPNs, Docker and Kubernetes, dev servers such as Vite, Angular and Jupyter, games), searchable by number or name and filtered by kind; ranges such as IRC 6665-6669 match any port inside them.
- Typing a port number explains it: its IANA range (system, user or dynamic), whether Linux and BSD need root to listen on it, whether Linux, Windows or macOS use it for outgoing connections, and whether browsers refuse it (the Fetch standard's 83 bad ports).
- A web page cannot see which ports are open on the computer, so the page says so and gives the Linux, macOS and Windows commands to check that port.

### Tests

- Known answers for PostgreSQL on 5432, root and browser blocking on 22, a port inside the IRC range, the dynamic range and outgoing-connection ranges, an out-of-range number, search by name, the category filter and the bad-port list.

## [1.8.9] - 2026-11-15

The Image Metadata Viewer signs images and checks their signatures.

### Added

- **Sign and verify** in the Image Metadata Viewer: create a signing key (ECDSA P-256, made in the browser and saved as a file you keep), or load a saved one, then download a signed copy of a JPEG or PNG. The signature covers the picture data, the signer's name, the time and the public key, and is stored in the EXIF user comment.
- Opening a signed image checks it at once: it shows the signer, the time and the key fingerprint, or says that the picture changed after it was signed. Editing the metadata with the tool keeps the signature valid; re-saving or editing the picture breaks it, and removing the metadata removes it.

### Tests

- Known answers for the key file, the fingerprint shown, the signed copy's name, the check on opening it, a signature that stays valid after a metadata edit, a changed byte in the picture reported as changed, and a cleaned file with no signature.

## [1.8.8] - 2026-11-15

The Image Metadata Viewer writes metadata too, and cleans many images at once.

### Added

- **Edit metadata** in the Image Metadata Viewer: write a description, author, copyright, the date taken and a location (keep the one in the file, remove it, or set new coordinates) into a copy of a JPEG or PNG. The form starts from what the file says; camera, lens and exposure details, the orientation and the software already in the file are kept; the picture data is copied unchanged. A new EXIF block replaces the old one (other blocks such as the colour profile stay).
- **Remove metadata from several images**: choose JPEG, PNG and WebP files and get them back cleaned, losslessly, in one ZIP.

### Tests

- Known answers for the editor's starting values, the written description, author and copyright, a new location (with a decimal comma), the kept camera details and orientation, and a three-file cleaning ZIP; an axe state with an image loaded. A Pillow check during development read every written field back.

## [1.8.7] - 2026-11-15

The Image Compressor handles several images at once and can aim for a file size.

### Added

- **Image Compressor** takes several images at once (chosen or dropped), with a maximum width and height, quality, JPEG, WebP or PNG output (and AVIF where the browser can encode it), and an optional target size in KB: it finds the highest quality that fits and shrinks the image when even the lowest does not, saying when the target cannot be reached. Each result shows the old and new size and dimensions with the saving, has its own download and a before and after slider, and several results download together as a ZIP. Images are read on the device; the copies carry no EXIF metadata or location.

### Tests

- Two 800 × 600 images under a 300 px height limit and a 20 KB target, their file names, the ZIP button and the before and after slider.

## [1.8.6] - 2026-11-15

The Favicon Generator makes a complete favicon set.

### Added

- **Favicon Generator** works from a letter or emoji, or from your own image (fit inside or fill), with a square, rounded or circle shape and an optional transparent background. It draws 16, 32 and 48 px icons, the 180 px Apple touch icon (always opaque, as iOS needs), and the 192 and 512 px Android and PWA icons; saves a multi-size `favicon.ico`, a `site.webmanifest` with your app name and theme colour, and the HTML that links them; and downloads everything as one ZIP. The image is read on the device and never uploaded.

### Changed

- The ZIP writer the QR Batch Generator introduced is now a shared module, `assets/js/core/zip.js`, precached for offline use.

### Tests

- Known answers for the ICO directory (16, 32 and 48 px PNG images), the manifest, the ZIP's nine files, the HTML snippet, an image filling the icon, a transparent circle's empty corner and the always-opaque Apple icon.

## [1.8.5] - 2026-11-15

A new Country Time Zones tool.

### Added

- **Country Time Zones** (tool 103): pick any of 247 countries and territories (names in English or Turkish, from the browser) and see each of its time zones with the region it covers, the local time now, the UTC offset and abbreviation, whether daylight saving is used and in effect, and the date and new offset of the next clock change. It lists the other countries that share the offset right now, and converts a date and time in any time zone into the country's zones, UTC and this device's zone. Zones come from the IANA tz database 2026f (public domain); offsets and daylight saving rules come from the browser.

### Changed

- The offline copy also stores tool data under `assets/js/data/`.

### Tests

- Known answers for offsets (Istanbul, New York in winter and summer, India, Nepal, Newfoundland), the 2026 US clock change on 8 March at 07:00 UTC, Istanbul noon in UTC, and the tool's tables for the United States and Türkiye.

## [1.8.4] - 2026-11-15

A new Credit Card Validator.

### Added

- **Credit Card Validator** (tool 102): type or paste a card number and see its network (Visa, Mastercard, American Express, Troy, and Discover, JCB, Diners Club, UnionPay, Maestro and Mir), whether the length suits that network, whether the Luhn check digit is right (and which digit would be), the industry digit, the issuer number (BIN) and the account part, the expiry date and the security code length (four digits on the front for American Express). The number is checked on the device only: it is never sent, saved or put in a share link.
- The page says plainly what a number cannot tell: whether the card exists, works or has funds, which bank issued it (that needs a BIN database), or an American Express "Member since" year, which is printed on the card and is not part of the number.

### Tests

- Known answers for every network's prefixes, the Luhn check, a mistyped digit, American Express grouping and security code, an expired date and Troy's national industry digit. The browser smoke suite now takes the tool count from the catalogue.

## [1.8.3] - 2026-11-14

Six tools that overlapped with another one now do something of their own.

### Added

- **JSON Validator** checks JSON against a JSON Schema you paste beside it (draft 2020-12 and draft-07 keywords: types, required and additional properties, patterns, formats, numbers and lengths, arrays, `$ref` and `$defs`, `allOf`/`anyOf`/`oneOf`/`not`, `if`/`then`/`else`) and lists every problem with its JSON path.
- **JSON Minifier** accepts JSON with comments and trailing commas (JSONC, as in `tsconfig.json` and editor settings) and can escape non-ASCII characters.
- **Open Graph Tag Generator** previews the link the way Facebook, X, LinkedIn and WhatsApp show it, with a local image of your choice (never uploaded; remote images are still not loaded), and checks the title and description length, an HTTPS image URL and the 1200 × 630 image size.
- **Find and Replace** runs a list of rules in order, each on the result of the one before, and shows how many each one replaced.
- **Image Metadata Viewer** reads EXIF from JPEG, PNG and WebP: camera and lens, exposure, aperture, ISO, date, orientation, author, and the GPS location with a warning and an OpenStreetMap link; XMP, IPTC, ICC profiles, comments and PNG text are listed too. "Download without metadata" saves a copy with all of it removed and the picture data untouched (no re-compression); a JPEG keeps only its orientation.
- **QR Batch Generator** downloads all codes as one ZIP, takes "name, value" lines whose names become the file names, and offers 300, 500 and 1000 px sizes.

### Fixed

- Find and Replace counted capture groups as matches when "Global replace" was off, and its Turkish count message was never translated.
- The Image Metadata Viewer wrote its results as a table inside a table.
- The drop zones of the Image Metadata Viewer, Image to Base64 and Image Dimension Checker did not open with Enter or Space; every element with `role="button"` now does.
- The QR Batch Generator's single downloads could be cancelled because the link was revoked at once.

### Tests

- `tests/tool-vectors.mjs` checks 54 tools with 237 known answers, including a schema with six kinds of problem, JSONC, rule lists, the Open Graph checks with a local 1200 × 630 image (and no request to the image URL), EXIF from a Pillow-made JPEG and its cleaned copy, and the QR ZIP's file names. The axe audit adds the schema problem list and a second replace rule.

## [1.8.2] - 2026-11-14

Every tool is now named and described in one place, and every description says what the tool does today.

### Changed

- `_data/tools.json` is the only source of a tool's name and descriptions. Its `name` goes into the page title, the `<h1>`, the breadcrumb and the home page card; `desc` into the line under the `<h1>`, the home page card and the tool finder; and a new `meta` field (or `desc`) into the meta, Open Graph, Twitter and JSON-LD descriptions. Until now a tool could be described four different ways, and 41 home page cards differed from the catalogue.
- Twelve tools that had two or three names now have one, for example "YAML to JSON Converter", "JSON Key Sorter", "CSS Unit Converter", "Query String Parser and Builder" and "File Checksum".

### Fixed

- Descriptions that promised what a tool does not do: EXIF and GPS in the Image Metadata Viewer, URLs in the Image Dimension Checker, uploaded images and many sizes in the Favicon Generator, sorting by value in the JSON Key Sorter, "diverse datasets" in the Random Name Generator, percentages in the CSS Unit Converter, and redundant declarations and unused attributes in the CSS and HTML minifiers.
- Descriptions that missed what a tool does: SHA-384 in the HMAC Generator, Rankine and Réaumur in the Temperature Converter, passphrases in the Password Generator, signature checks in the JWT Decoder, and the features added in 1.8.0 and 1.8.1 (Text Diff, JSON Formatter, Regex Tester, Markdown, SQL, YAML, CSV, Text Sorter, Case Converter, Color Converter, Base64, URL Parser, Password Strength).
- The ASCII Converter and Slug Generator descriptions had no Turkish translation.

### Tests

- `tests/site-audit.mjs` checks that every tool page's title, `<h1>`, breadcrumb, description line and meta tags, and its home page card, match the catalogue.

## [1.8.1] - 2026-11-14

Bug fixes from a review of all 101 tools, each tried with real-world and edge-case input.

### Fixed

- **SQL Formatter** split `'it''s'` into `'it' 's'` and squeezed the spaces inside strings, which changed the query. It now reads strings, quoted names and `--` / `/* */` comments exactly, upper-cases every keyword, indents subqueries and `AND`/`OR`, and keeps `BETWEEN … AND` on one line.
- **YAML to JSON** refused most real files. It now reads `[a, b]` and `{k: v}` with plain values, `|` and `>` multi-line text, anchors, aliases and `<<` merges, `0o`/`0x` numbers, comments, several documents, and errors name the line.
- **CSS Minifier** stopped at the first custom property or `url(...)` and never removed the spaces around `{ } : ; , >`. It now minifies the whole file, keeping strings, `calc()`, `url()` and `a :hover` intact.
- **JavaScript Minifier** stopped at the first regular expression, division or template literal. It now handles all three and removes the whitespace a statement does not need; every script in this project still parses after minifying (about 20% smaller).
- **HTML Minifier** stopped at `<!DOCTYPE>`. It now minifies whole documents, compacts `attr = "x"`, and a new option collapses whitespace in text (`<pre>`, `<textarea>`, scripts and styles are kept).
- **Number Base** left the previous number's conversions on screen when the input was invalid (such as `12.5`). It clears them and says which digits the base takes; `0x`/`0b`/`0o` prefixes and grouped digits (`1111 0000`) are accepted.
- **Color Converter** accepted only `#rrggbb`. It now reads `#rgb`, `#rgba`, `#rrggbbaa`, colours without `#`, `rgb()`/`rgba()`, `hsl()`/`hsla()` and CSS colour names, carries the alpha into every format and says when it cannot read a colour.
- **Base64** decodes the URL-safe alphabet (`-`, `_`), missing `=` padding and line breaks, and can encode URL-safe output.
- **Hex Codec** kept the old result after an error; it also reads `0x48, 0x65`, `\x48` and `48:65`.
- **Timestamp** showed the year 55840 for a millisecond value in seconds mode. 13, 16 and 19 digits are read as milliseconds, microseconds and nanoseconds, and the result says so.
- **Case Converter** lowered `İ` and `I` by the interface language instead of the text's: `İSTANBUL` became `i̇stanbul` on English pages. A Text language choice (automatic by default) fixes it. `XMLHttpRequest` and `userID` are split into words, and CONSTANT_CASE is added.
- **Remove Duplicate Lines** did not treat `IŞIK` and `ışık` as the same line.
- **Text Sorter** sorted Turkish words in English order (`şeker` before `su`) and put `file10` before `file2`. It now uses the Turkish alphabet when the text is Turkish (or when chosen) and natural number order; numerical sort puts lines without a number last.
- **CSV to JSON** read semicolon CSV (what Excel saves in Turkish) as one column. The delimiter is detected, or can be chosen.
- **Password Strength** only knew ten common passwords. It now spots a common English or Turkish word or name with characters added (`Galatasaray1905`, `P@ssw0rd!`), keyboard and number runs (`qwerty`, `1qaz2wsx`, `fgğıod`), repeats and a year at the end, and says which.
- **Favicon Generator**'s HTML snippet held a cut-off data URL and a `favicon-192.png` it never made; it now links the three files it downloads. Emoji such as 🇹🇷 are no longer cut in half.
- **URL Parser** shows the username and password, the host in Unicode for `xn--` names and the decoded path.

### Tests

- `tests/tool-vectors.mjs` checks 50 tools with 213 known answers, including every fix above; the tool count is now counted, not written by hand. `tests/conversion-regressions.mjs` covers the new YAML, CSS and HTML behaviour.

## [1.8.0] - 2026-11-14

Four tools grow up (Text Diff, JSON Formatter, Regex Tester, Markdown Previewer), and every page now passes an automated accessibility audit.

### Added

- **Text Diff:** "Ignore whitespace" and "Ignore case", a Unified / Side by side switch, line numbers on both sides, and the changed words marked inside each changed line. Large texts no longer freeze the tab: the common start and end are set aside first, and a comparison that is still too big says so.
- **JSON Formatter:** indent of 2 spaces, 4 spaces or a tab, and a Text / Tree switch. The tree opens two levels, draws deeper levels and long arrays (200 items at a time) when you open them, works with the keyboard, and has Expand all and Collapse all.
- **Regex Tester:** "Replace with" and a live result, with `$1`, `$<name>` and `$&`; without the `g` flag only the first match is replaced, as in JavaScript. The result can be copied or downloaded. The `d` and `v` flags are accepted.
- **Markdown Previewer:** "Download HTML" saves the preview as a standalone page, titled and named after the first heading.
- **Accessibility audit:** CI runs axe-core 4.14 on all 209 English and Turkish pages, on desktop and a phone, and with the tool finder and keyboard shortcuts open, and fails on any WCAG 2.2 A/AA or best-practice violation.

### Fixed

- The Markdown editor and preview sit side by side again; since 1.7.4 the "Open file" button had pushed the editor to the right and the preview below it.
- The JSON Formatter did nothing with `0`, `false`, `null` or `""`, which are valid JSON.
- The QR Code Reader's drop zone opens the file picker with Enter and Space.
- Text that was too faint is easier to read: Meta Tags counters, the Open Graph preview address, User Agent and URL Parser labels and the 404 footnote. Random Color and Color Palette write each colour's code in black or white, whichever reads better on it.
- Screen readers hear the visible text in every button name (the Esc buttons, the timestamp's ms button, the file drop zones), the copy columns in Bytes and Unit Converter have a header, and six tools no longer skip a heading level.
- The password show/hide button is easier to tap, the licence text can be scrolled with the keyboard, and the Turkish Regex Tester no longer has two regions with the same name.
- Random Color's hue and saturation fields show 360 and 100 in full.
- Success and error toasts were almost transparent, so over a light button their text could not be read; they are opaque now. The Random Token Generator no longer greets every visit with a "1 token generated!" toast.

### Tests

- `tests/axe-audit.mjs` (318 page states, including a success and an error toast over a light button). `tests/tool-vectors.mjs` checks 44 tools with 173 known answers, including both diff views, the JSON tree, regex replacement and the Markdown HTML file. The tool-page suite fails when a file or copy button row lands inside a side-by-side layout, and the audit regressions press Enter and Space on the QR drop zone.

### Documentation

- The README keeps only the last three releases and links to this changelog. README, CONTRIBUTING and SECURITY describe the privacy page, the update notice, the axe audit and the `.field-actions[data-for]` hook.

## [1.7.6] - 2026-11-14

A privacy page that says exactly what stays in your browser, and a notice when a new version is ready.

### Added

- **Privacy page** (English and Turkish), linked from every footer next to "No data leaves your device.": no accounts, cookies, analytics, ads or tracking; each item Toolkit keeps in your browser by name (language, recent tools, the Typing Speed Test's options and opt-in records, the redirect note) and the offline copy; what happens to text, files, the camera, the clipboard and share links; and what the website host, GitHub Pages, can see.
- **"A new version of Toolkit is ready."** When a newer release takes over a page you have open, a notice offers Reload. It never reloads by itself, so nothing you typed is lost, and it stays quiet on your first visit or when the page is already up to date. A tab left open looks for a new release when you come back to it, at most once an hour.

### Tests

- `tests/site-audit.mjs` checks that the privacy page lists exactly the storage keys the scripts use and that every footer links it.
- `tests/offline-e2e.mjs` publishes a pretend next release to the installed site: the notice appears, Reload reloads, and neither the first install nor a worker of the page's own release shows it.
- The privacy pages join the layout, accessibility, Turkish and offline checks.

## [1.7.5] - 2026-11-14

Six tools learn something new: check a JWT's signature, scan a QR code with the camera, MD5, UUID v7, passphrases and OKLCH.

### Added

- **JWT Decoder** checks the signature: paste the secret for HS256/384/512, or the public key as PEM, JWK or JWKS (the token's `kid` picks the key) for RS, PS and ES 256/384/512 and EdDSA. Unsigned tokens (`alg: none`) are flagged, and an HMAC token checked against a public key is refused, a known attack. Everything runs in your browser.
- **QR Code Reader** scans with the camera: it prefers the rear camera, reads about five frames a second, stops as soon as it finds a code or when you leave the tab, and keeps every frame in the browser.
- **Hash Generator** and **File Checksum** compute MD5, marked legacy, to compare published checksums.
- **UUID Generator** makes version 7 UUIDs (RFC 9562): time-ordered, so a batch comes out in ascending order. **UUID Validator** shows when a v7 UUID was created.
- **Password Generator** has a Words mode for passphrases from English or Turkish word lists, with separator, capitals and a digit; the strength meter now shows the bits.
- **Color Converter** shows OKLCH and HWB next to HEX, RGB and HSL.

### Fixed

- The JWT Decoder showed letters such as Ç or ş in claims as garbled text; header and payload are now read as UTF-8.
- The UUID Generator's link-preview description was cut off and appeared in English on the Turkish page.
- The SHA-1 warning in the Hash Generator had no Turkish text.

### Tests

- `tests/tool-vectors.mjs` now checks 41 tools with 149 known answers, including 15 JWT cases signed by Node's own crypto (valid keys of every family, wrong keys, a tampered payload, `alg: none` and the HMAC/public-key confusion), RFC 1321 MD5 vectors, ordered v7 UUIDs, OKLCH against CSS Color 4 values, passphrases, and a QR code shown to the camera as a canvas stream.

## [1.7.4] - 2026-11-14

Open files straight into the tools, and copy or download every result.

### Added

- "Open file" on 33 text fields in 31 tools, and a file dropped onto the field works too: the JSON, YAML, CSV, XML, SQL, CSS/JS/HTML, Markdown, text diff and line tools, plus JSON to TypeScript and Markdown, XML to JSON, CSV Viewer, AES-GCM, PEM/JWK, Certificate Inspector, HTTP Header Analyzer and Sitemap Generator. Files are read as text in your browser and never leave it; files over 5 MB are refused.
- Download on 22 results, with a fitting file name: `formatted.json`, `data.yaml`, `data.json`, `sorted.json`, `formatted.sql`, `formatted.xml`, `minified.html`/`.css`/`.js`, `types.ts`, `table.md`, `public-key.pem`, `private-key.pem` and the text tools' `.txt` files.
- Copy on the 18 results (in 17 tools) that had none: JSON to TypeScript and Markdown, XML to JSON, AES-GCM, both RSA keys, Certificate Inspector, Sitemap, TOTP code, HTTP header report, cron runs, Unix symbolic mode, CSS specificity and clamp, Unicode, time zones, date duration and colour contrast.

### Changed

- The new buttons sit next to an existing Copy button in its style, or to the right of the field's label, without moving fields that stand side by side. Expansion tools leave space between their run button and the next field.

### Tests

- New `tests/tool-io-e2e.mjs` (in CI) drops and opens files into every field that takes them, including the 5 MB limit, and checks that every Copy and Download hands over the exact result under the configured name, in English and Turkish.

## [1.7.3] - 2026-11-14

A lighter home page, clearer names for screen readers and voice control, and an up-to-date bcrypt.

### Changed

- The bcrypt tool uses bcryptjs 3.0.3 (was bcrypt.js 2.4.3). New hashes start with `$2b$`, like other current implementations; `$2a$` and `$2y$` hashes still verify, and known test vectors give the same results as before. The GitHub Advisory Database lists no advisories for any of the three bundled libraries; the QR generator and jsQR were already on their latest releases.
- The home page lists all 101 tools in its HTML and no longer loads the tool catalogue up front (the finder loads it when it opens, as on tool pages), English pages skip the translation pass they never needed, and off-screen cards are laid out only as they come into view. On a phone-speed CPU the home page does about a fifth less work, and its script time drops from 90 to 35 ms; Lighthouse moves from 94 to 100.

### Fixed

- The bcrypt tool now warns when a password is longer than 72 bytes: bcrypt ignores the rest, and letters such as ğ count twice.
- On phones the QR generator's options no longer jump down after the page loads (layout shift 0.061 → 0.003).
- Buttons say what they show: "Find tools", "Language: English", the "Esc" close buttons and Timestamp's "s"/"ms" now carry their visible text in their accessible names, so voice control and screen readers match what is on screen.
- 18 labelled areas in 14 tools (results, previews, tables) get a role, without which screen readers dropped their names.
- The licence text is 12 px on phones (was 11.2 px).

### Tests

- `tests/accessibility-audit.mjs` rejects a labelled element without a role and a control whose name leaves out its visible text; `tests/shortcuts-share-e2e.mjs` checks the same for controls built by script.
- `tests/tool-vectors.mjs` checks bcrypt against OpenBSD/jBCrypt vectors under every prefix, the `$2b$` default and the 72-byte warning.
- `tests/audit-regressions.mjs` checks that the home page leaves the catalogue to the finder; `tests/site-audit.mjs` pins the new library's checksum.

## [1.7.2] - 2026-11-14

Every tool now has an icon of its own.

### Changed

- 30 tools get a new icon, so no two of the 101 tools share one any more. Before, Hash, Hex and Number Base all showed "#", JSON Diff and Text Diff a bar chart, Binary Text and Bytes a monitor, and the image tools the same picture; a few more pairs (two globes, two targets, two tables, two database cylinders) looked alike. The new icons say what each tool does: "0x" for Hex, an abacus for Number Base, ".*" for Regex, tally marks for the Word Counter, a gauge for Password Strength, an ID card for UUID, a drive for Bytes, and more.
- The home page cards now take their icons from `_data/tools.json` when the site is built, so they can no longer drift from the tool pages.

### Tests

- `tests/site-audit.mjs` fails when two tools share an icon or a home page card shows another icon than the catalogue; `tests/shortcuts-share-e2e.mjs` checks that all 101 home cards show different icons.

## [1.7.1] - 2026-11-14

Every tool has its own icon, "?" lists the keyboard shortcuts, and ten tools can be shared as a link.

### Added

- "Copy link" on ten tools whose input is worth passing on: Regex Tester, Cron Expression Assistant, JSON Diff, Text Diff, cURL Builder, CSP Generator, JSON Formatter, SQL Formatter, CSS Specificity Calculator and JSON to TypeScript. The link carries the current input in its `#share=` fragment, which browsers never send to a server; opening it fills the tool and runs it. Links that are broken, too long or meant for another tool change nothing, and the input is only ever put into the fields as text. Tools whose input is usually a secret (keys, tokens, passwords) have no share link.
- "?" opens a list of the keyboard shortcuts the page answers to: Ctrl/Cmd + K, "/" on the home page, Ctrl/Cmd + Enter on tool pages, Esc and "?". A "Keyboard shortcuts" button in the footer opens it too. It never opens while you type in a field.

### Changed

- The 22 tools that shared one placeholder icon (AES-GCM, RSA, PEM/JWK, certificates, TOTP, CSP, cURL, HTTP headers, cron, Unix permissions, CSS specificity and clamp, JSON to TypeScript and Markdown, XML to JSON, CSV viewer, Unicode, time zones, date duration, image compressor, sitemap, colour contrast) each have their own, on the home page, in the tool header and in related-tool rows.

### Tests

- New `tests/shortcuts-share-e2e.mjs` (in CI) presses real keys in Firefox: "?" on the home, tool, licence, 404 and Turkish pages with focus and Esc checks, never while typing; shares each of the ten tools and reopens it from the link; refuses ten kinds of broken or hostile links and keeps markup as plain text; and checks that no request carries the shared input. It also checks that all 101 home cards have an icon.
- `tests/site-audit.mjs` checks the share buttons against `_data/tools.json`, that the new icons are unique, and that every core script a page loads is available offline.

## [1.7.0] - 2026-11-14

Every tool now leads to the next one.

### Added

- Every tool page ends with a row of four related tools and a link to the rest of its category ("Related … All security tools →"; on the Turkish pages "İlgili … Tüm güvenlik araçları →"). The four were picked by hand for all 101 tools and live under `related` in `_data/tools.json`; `build.py --related` writes the row, and a future tool without the list gets the tools that share most of its tags. The row is plain links, so it adds no script, and the category link always has a line of its own so every page shows it the same way.

### Fixed

- On phones the breadcrumb squeezed its items instead of wrapping, so on 47 Turkish tool pages and on Random Number Generator "← All Tools", the category and the tool name each broke over two lines. It now wraps between items.

### Tests

- `tests/tool-pages-e2e.mjs` measures every tool page in English and Turkish at 1440 px and 390 px: the header, breadcrumb and related-tools row share one column, the row sits between the tool and the footer, its links stay inside it on one line without overlapping, the category link has its own line, no breadcrumb item breaks, and nothing scrolls sideways.
- `tests/site-audit.mjs` checks that every English and Turkish tool page has one labelled related-tools row linking the four tools from `_data/tools.json` and its category.

## [1.6.7] - 2026-11-14

More tools show what they do in one click, every tool runs from the keyboard, and the Turkish "page not found" page is finally Turkish.

### Added

- "Try a sample" on 24 more tools, 64 in all: the JWT decoder, HMAC, Timestamp, Number Base, Case Converter, Hex, HTML and Binary codecs, Color Converter, Text Cleaner, Deduplicate Lines, Line Numbers, Text Reverser, ROT13, ASCII, Slug, MIME Lookup, Password Strength, Color Contrast, CSS Clamp, Unicode Inspector, Date Duration, Time Zone Converter and AES-GCM. Each has two examples with Turkish names. An example can now click several controls in order, so the Timestamp sample switches to seconds before converting and the MIME sample looks up by extension.
- Ctrl+Enter (⌘+Enter on a Mac) in a tool's field runs the tool on every page: it presses the nearest primary button around the field, which announces the shortcut in `aria-keyshortcuts` and a tooltip. Read-only result fields are left out. Tools with their own shortcut keep it (Base64's Shift to decode, the typing test), and the tools that already ran on Enter now claim the key, so nothing runs twice.

### Fixed

- A missing address under `/tr/` showed the 404 page in English unless Turkish had been chosen before, which is the usual case for a visitor from a search. It is now Turkish there, and its home, licence and tool links lead to the Turkish pages.
- On phones a long licence line wrapped to the left edge of the box, so the indented clauses lost their shape. `build.py --license` now publishes `LICENSE` one line per span with a hanging indent as wide as the line's leading spaces, so a wrapped line continues under its own text. The text is still exactly `LICENSE`, and wide screens look as before.
- The JWT decoder's copy buttons for the header and the payload had no Turkish label, and the signature's never reached the Turkish page. All three now read "Başlığı Kopyala", "Yükü Kopyala" and "İmzayı Kopyala".

### Tests

- `tests/tool-pages-e2e.mjs` fails when a sample only fills its fields: something else on the page has to change, with no error toast. It presses Ctrl+Enter in every field of every tool and checks that the key is handled and that at most one button runs (169 fields). On the licence pages it checks that no wrapped line starts left of its own text on a phone.
- `tests/offline-e2e.mjs` opens a missing `/tr/` address with no stored language and checks the Turkish heading and links.
- `tests/site-audit.mjs` lists the 24 new sample buttons, expects 128 example names, and checks that the licence block holds only line spans and still reads as `LICENSE`.

## [1.6.6] - 2026-11-14

The licence text reads cleanly on phones.

### Fixed

- The licence centres its first three lines ("Apache License", the version and the URL) with up to 33 leading spaces. Below about 560 px those spaces no longer fit, so each line broke over two lines under a run of blank indent. Up to 640 px the title now drops the leading spaces and keeps its three lines; wider screens still show it centred. The licence text itself is unchanged.

### Tests

- `tests/site-audit.mjs` allows only the title span inside the licence block and still compares the text with `LICENSE`.
- `tests/tool-pages-e2e.mjs` checks that the licence title takes three lines on both licence pages at 1280 px and 390 px.

## [1.6.5] - 2026-11-14

The licence page now matches the tool pages.

### Changed

- The licence page, in English and Turkish, uses the tool-page header: an icon tile with the title, the description under it, and the same left edge as the breadcrumb and the licence card. The centred "Open Source" label and the old section heading are gone. The breadcrumb marks the current page for screen readers and the section is named by its heading.

### Tests

- `tests/tool-pages-e2e.mjs` checks the header alignment of `license/` and `tr/license/` at 1280 px and 390 px along with the tool pages, and clears the stored language after a Turkish page so the English pages checked next are not redirected.

## [1.6.4] - 2026-11-14

The QR Code Generator's live preview is now in view on phones.

### Fixed

- On phones the QR preview came after every setting, about 1,400 px down a 390 px wide screen, so the live preview and its scan check could not be seen while typing. On screens up to 768 px wide the preview now sits under the content picker, with the capacity line beside it and the scan check and notes under it, and the content fields follow. At 390 px the preview and the first field share the first screen. Larger screens keep the preview column beside the form.
- Only parts you cannot tab to move up, and the download buttons stay after Generate, so the keyboard still walks the page from top to bottom.

### Tests

- `tests/qr-generator-e2e.mjs` checks the layout in English and Turkish at 390 px and 320 px, with an empty form, a readable code and a code with notes: the preview is in the first screen under the content picker, what stands beside it fits its height, nothing scrolls sideways, and the tab order never jumps back up the screen. At 1280 px it checks that the preview, check and downloads still form a column beside the form.

## [1.6.3] - 2026-11-14

A much more capable QR Code Generator that checks its own output.

### Added

- QR Code Generator: live preview. The code redraws as you type or change a setting; the Generate button is still there.
- Scan check: every code is decoded again with jsQR from the very image you download (scaled to camera-like resolution when it is larger than 1024 px), without colour inversion, the way phones read it. The page says whether it scans, and why it might not: light code on a dark background, contrast under 4:1, a margin under 2 modules, a logo without error correction H, a dense code (version 16 or more), or modules smaller than 3 px.
- Capacity line: QR version, module count and bytes used against the most the chosen level holds. Content that does not fit says by how much instead of failing with a library error.
- SVG download, and PNG sizes up to 2048 px (was 512) for print. PNG and SVG come from one geometry, so they always show the same code.
- Downloads are named after their content, for example `qr-wifi-cafe-istanbul.png`, instead of `toolkit-qr.png`.
- New content types: contact card (vCard 3.0), calendar event (iCalendar, timed or all-day) and location (`geo:`). Wi-Fi gains WPA3 (SAE), a show/hide password button, and leaves the password out of open networks.
- Style options: round dots and rounded corner markers. Finder and alignment patterns stay solid, so decoders still lock on.
- Optional logo in the middle, read in the browser and never uploaded. Choosing one switches error correction to H. It covers 14% or 16% of the code width. Tests in Firefox and Chromium found that jsQR and ZXing read logos up to 30%, but ZBar fails from 18%, once the logo hides the middle alignment pattern of version 7-13 codes.

### Fixed

- Email QR codes wrote spaces in the subject and body as "+", which mail apps show literally ("Hello+from+Toolkit"). They are now `%20`, and line breaks are `%0D%0A` (RFC 6068).
- A link typed without a scheme (`example.com`) now gets `https://`, so phones open it instead of treating it as text.
- The Turkish page showed the email, SMS and Wi-Fi form labels in English; they are translated now.
- The preview no longer adds its own white frame around the code, so it shows the margin you chose.

### Tests

- New `tests/qr-generator-e2e.mjs`, also run in CI:
  - checks the byte-capacity table (160 values) and the alignment-pattern positions (799 patterns, versions 2-40) against the QR library;
  - checks every content type's payload, decoded back from the page;
  - decodes the PNG and SVG exports of every style, colour, logo and size, including a 64-image size sweep and version 40 at 2048 px, with jsQR, ZBar and ZXing-C++;
  - checks the warnings for unreadable codes, the overflow message, download names and sizes, the logo picker and the Turkish page.
- CI installs ZBar and librsvg for this suite.

## [1.6.2] - 2026-11-14

Every tool page now has the same column, so the header stays put when you move between tools.

### Fixed

- Markdown Previewer, QR Code Generator and Text Diff Checker used a wider column than the other 98 tools, and their breadcrumb stayed in the narrow one, about 100 px to the right of the title. They now use the same 900 px column as every other tool; their two-column layouts still fit. `build.py --tool-headers` also gives the breadcrumb the header's container, so the two cannot drift apart again.
- Random Name Generator, Random Number Generator and Slug Generator drew their tool in a narrower, centred box under a full-width header; they now use the full column like every other tool.
- `tests/tool-pages-e2e.mjs` checks on every tool page, on desktop and mobile, that the breadcrumb, the icon, the "Try a sample" button and the tool share the header's left and right edges, and the site audit fails if a tool page uses the wide container.

## [1.6.1] - 2026-11-13

### Fixed

- After a release, the first visit of a returning visitor could show the new page with the previous release's stylesheets and scripts (in 1.6.0, the tool header without its layout) until the next reload. The previous service worker took the new HTML from the network but answered CSS and JavaScript from its cache. `build.py` now writes `?v=<CACHE_VERSION>` into every page's stylesheet and script links, so each release uses URLs the previous worker has never cached and the browser fetches them. `sw.js` answers its own version from the precache and sends any other version to the network without caching it, and `command-palette.js` loads the tool catalogue with the same version.
- The service worker fills a new cache with fresh copies instead of ones the browser kept for up to ten minutes, so a release can no longer be precached with files from the release before.
- `tests/offline-e2e.mjs` checks that every page links its assets with the current version, that the precache answers versioned links offline, and that a newer release's asset comes from the network and is not cached. The typing test's hand-written `?v=43` and `?v=42` links are replaced by the shared version, and sitemap `lastmod` dates ignore the version so releases do not touch every page's date.

## [1.6.0] - 2026-11-13

Tool pages get the same left-aligned look as the home page. No tool is added or changed.

### Changed

- New header on all 101 tool pages, in English and Turkish: left-aligned, with the tool's catalogue icon beside the title and the description below. The category pill above the title is gone; the category now sits in the breadcrumb ("All Tools / Security / Hash Generator") and links to that tab on the home page.
- The "Need a spark?" box is replaced by a "Try a sample" button beside the header, on the 40 tools that have examples. Tools start higher on the page.
- The home page opens on a category tab when its address ends in `#category-<name>`, for example `index.html#category-security`.
- The new `build.py --tool-headers` step (part of `--all`) generates the breadcrumb and header of every tool page from `_data/tools.json`, so the icon and category always match the catalogue, and the expansion-tool template uses it too. The site audit checks every page's header, icon and category link, and a browser test follows the category link to the home page.
- README screenshots of the password generator, the Turkish JSON formatter and the phone layout show the new header.

## [1.5.1] - 2026-11-13

Lighter tool pages and a more descriptive home page title. No tool is added or changed.

### Changed

- The home page title names what the site is: "Toolkit | 101 Free Developer Tools in Your Browser", and "Toolkit | 101 Ücretsiz Geliştirici Aracı" on `/tr/`. `og:title` and `twitter:title` follow it, and `build.py --tool-count` keeps the number in step with the catalogue.
- Only the home page loads the tool catalogue (`tools-data.js` and `extra-tools-data.js`) up front. On every other page `command-palette.js` fetches it the first time the tool finder is about to open (hovering or focusing the "Find tools" button, or Ctrl/Cmd + K), shows "Loading tools…" meanwhile, and says so if the list cannot be loaded. The tool names and descriptions move out of the shared Turkish pack into their own `assets/js/i18n/tr/catalogue.js`, which `/tr/` pages fetch together with the catalogue. An English tool page loads about 46 KB less JavaScript (10 KB compressed), and a Turkish one about 71 KB less (18 KB compressed).
- New browser tests check that tool pages leave the catalogue out until the finder opens, that the finder then lists and searches every tool and remembers the current one, and that a Turkish tool page fetches the Turkish catalogue pack and shows the finder in Turkish.

## [1.5.0] - 2026-11-13

A calmer, monochrome look, and pages roughly half the size of 1.4.0 on a first visit. No tool is added or removed.

### Changed

- New visual design on every page: near-black background, one light accent, flat surfaces and the system font. The cyan-purple gradients, background grid, glows, glass blur and neon badges are gone; colour is kept for meaning (success, warning, error, password strength). The colour tokens are renamed by role (`--accent`, `--accent-dim`, `--accent-ring`, `--accent-text`).
- The home page opens with a left-aligned headline, the tool search and a GitHub link, followed straight away by category tabs with tool counts and the tool cards. The "The Ultimate Toolkit" hero, the badge and the statistics box are removed, and cards show an icon, the name and the description. The card tilt effect is gone. New Turkish copy for the headline and subline.
- The logo keeps its shield but is drawn in flat light grey. The favicons and app icons put it on a dark rounded tile, and the social preview images (`og-en.png`, `og-tr.png`) and README screenshots are redrawn in the new style. The theme colour is `#0a0a0a`.
- Space Grotesk and the italic JetBrains Mono are no longer shipped, and JetBrains Mono is subset to Latin (with Turkish), punctuation, arrows and box drawing (73 KB to 48 KB). A first visit transfers about 100 KB instead of 185 KB on English pages and 115 KB instead of 230 KB on Turkish tool pages.
- The `/tr/` pages no longer load the whole Turkish catalogue. Their HTML is already translated, so at run time they only need the strings their scripts can produce. `build.py --turkish` now writes small packs to `assets/js/i18n/tr/`: one shared by every page for the core scripts (the tool finder, navigation, example starters) and one per page script, each holding the dictionary entries whose English text appears as a string in those scripts. A Turkish tool page now loads about 40 KB of Turkish strings instead of 140 KB (for Base64, 369 KB instead of 472 KB in all). `i18n-tr.js` and `i18n-expansion.js` remain the only place translations are written; `404.html` still loads them whole.
- `tests/turkish-pages-e2e.mjs` opens the tool finder and runs every Turkish tool page, then fails if the page shows English that the complete dictionaries would translate. The static-copy comparison now runs on `404.html`, the one page with the complete dictionaries.
- The home page no longer ships the unused `<template>` with the old single-page versions of the tools, about 40 KB and a third of its HTML.
- README and CONTRIBUTING describe the new design rules and images, and how to preview the site exactly as GitHub Pages serves it (404 page included) with the new `_scripts/serve.py`. The README opens with the link preview and has new screenshots, adding the Turkish pages and a phone. `.github/social-preview.png` is the matching 1280×640 image for the repository's social preview.

### Fixed

- Gradient Generator: the tooltip of the remove-stop button stayed in English on the Turkish page after a colour stop was added or removed.

## [1.4.0] - 2026-11-13

The Turkish pages are Turkish in their HTML, and English pages stop downloading Turkish copy. No tool is added or changed.

### Changed

- The `/tr/` pages now ship their body already in Turkish instead of English that the browser translated after loading. Search engines that do not run JavaScript, link previews and the first paint now see Turkish, and the brief flash of English on `/tr/` is gone. `build.py --turkish` translates the visible text and the `aria-label`, `title` and `placeholder` attributes with the browser's own `i18n.js` dictionaries and rules, run by the new `_scripts/translate.mjs`, so the two can never disagree. The build fails if a translated string would be translated again in the browser, or if an `<option>` has no `value`.
- `tests/turkish-pages-e2e.mjs` checks that every Turkish page equals the runtime translation of its English page and leaves the runtime nothing to translate, and runs the example starters and primary actions of all 101 Turkish tool pages.
- English pages no longer download the Turkish dictionaries. The shared Turkish strings and the rules for strings with numbers moved from `i18n.js` to the new `assets/js/core/i18n-tr.js`, and only the `/tr/` pages and `404.html` (which has no Turkish twin) load it together with `i18n-expansion.js`. Each English page saves about 142 KB of JavaScript (about 45 KB compressed): it now loads a 12 KB runtime instead of 155 KB.
- A visitor who chose Turkish and opens an English address is sent to its `/tr/` page by the new `assets/js/core/language-redirect.js`, which runs in `<head>` before anything is drawn and keeps the query string and fragment. Offline, when the service worker can only offer the English twin of an unvisited `/tr/` page, a per-tab guard in `sessionStorage` stops the two from redirecting to each other, and that page shows in English. `build.py --turkish` adds the redirect script to English pages and the dictionaries to the `/tr/` pages.
- Choosing Turkish on an English page always opens its `/tr/` twin; only `404.html` still translates in place. The browser tests that switched an English page to Turkish in place now open the `/tr/` page instead, and check that English pages load no Turkish dictionary, that the redirect works online and stops offline, and that the typing test keeps practice text untranslated and formats results in Turkish on its Turkish page.

## [1.3.1] - 2026-11-13

### Added

- Social preview images: `assets/images/og-en.png` and `og-tr.png` (1200×630), rendered from `_includes/og-card.html`. Every English and Turkish page now declares its language's image with `og:image` (plus size and alt text), `twitter:image`, and `twitter:card` set to `summary_large_image`, so shared links show a large card instead of a text-only one. `og:locale` and `og:locale:alternate` mark the page language.
- JSON-LD structured data on every indexable page, in its own language: `WebSite` for the home page, `WebApplication` with a two-step `BreadcrumbList` for each tool, and `WebPage` for the license page. It is a non-executable data block, so the Content-Security-Policy is unchanged.
- `build.py --metadata` (part of `--all`) generates both. The site and Turkish SEO audits check the tags, parse the JSON-LD, and check the images' format, size, and dimensions.

## [1.3.0] - 2026-11-12

Makes the Turkish interface visible to search engines: every page now has a Turkish address with Turkish metadata, linked to its English twin. No tool is added or changed.

### Added

- Every page has a Turkish address under `/tr/` (`/toolkit/tr/`, `/toolkit/tr/tools/<slug>.html`, `/toolkit/tr/license/`), so search engines can index and show the Turkish interface. Previously Turkish existed only as a client-side setting, and every URL was indexed in English. `build.py --turkish` (part of `--all`) generates these 103 pages from the English ones. Each copy declares `lang="tr"`, renders in Turkish regardless of the saved setting, and has its own Turkish title, description, Open Graph and Twitter tags and canonical URL, taken from the new `_data/seo-tr.json`. The build stops when a page has no Turkish entry or its English metadata changed since the Turkish copy was written.
- Reciprocal `hreflang` links (`en`, `tr`, `x-default` → English) on both language versions of every page, and the matching `xhtml:link` alternates in `sitemap.xml`, which now lists 206 URLs.
- Google Search Console ownership is verified with a `google-site-verification` meta tag on the home page, which must stay in `index.html` while the property exists. It replaces the `googlea232df08b3b74961.html` verification file, which is no longer published, and the site audit fails if the tag is removed.
- `tests/turkish-seo-audit.mjs` checks the generated pages, their metadata, references and the sitemap. `tests/turkish-pages-e2e.mjs` opens them in Firefox. Both run in CI.

### Changed

- On pages that have a Turkish twin, the language menu now opens the other URL instead of translating in place. Opening a `/tr/` page saves Turkish as the preference.
- The service worker is registered, and the typing test loads its word lists, relative to the site root rather than the page, so both also work from `/tr/`. Offline, an unvisited `/tr/` page redirects to its precached English twin, which renders in the saved language.
- The offline end-to-end test waits for the service worker to finish activating before it checks the cache; it was intermittently failing in CI.
- CONTRIBUTING, SECURITY and the vendor README describe the current build and tests: the Turkish page step and checks, every `build.py` flag, the Content-Security-Policy, and the automatic `CACHE_VERSION`.

### Fixed

- `.githooks/pre-commit` is tracked as executable. It was stored as a plain file, so git ignored the hook in fresh clones even after `core.hooksPath` was set.

## [1.2.2] - 2026-11-07

Completes the maintenance pass begun in 1.2.1: 1.2.1 fixed what the build and deployment produced; 1.2.2 removes the hand-synchronised lists and manual steps that let those faults happen.

### Changed

- `_data/tools.json` is now the single source of the tool catalogue. `build.py` generates the browser registries (`tools-data.js`, `extra-tools-data.js`), the expansion-tool shells, and `sitemap.xml` from it, and rejects duplicate slugs, unknown categories, and malformed entries. Previously the list was kept in sync by hand in three files plus the sitemap. The generated registries are identical to the former hand-written ones.
- `sitemap.xml` is generated in catalogue order with a `<lastmod>` per page that changes only when that page's bytes change (hashes and dates live in `_data/lastmod.json`). The `changefreq` and `priority` hints, which major search engines ignore, were dropped.
- The site audit derives the expected tool count from `_data/tools.json` instead of a hard-coded 101, and checks that each page's shell and the registries match it.
- Tool modules use the shared `escapeHTML` from `utils.js`; three private copies were removed (one was unused). The shared helper now accepts non-string values.

### Added

- An optional pre-commit hook in `.githooks/` runs `python3 build.py --check` and refuses a commit whose generated files are stale. Enable it with `git config core.hooksPath .githooks`.

### Removed

- `robots.txt`. Crawlers read it only at the host root, so the copy under `/toolkit/` was never used; submit the sitemap through the search engines' webmaster tools instead.

## [1.2.1] - 2026-11-07

### Fixed

- Returning visitors could receive new HTML alongside stale cached CSS and JavaScript, because the service worker serves assets cache-first and its `CACHE_VERSION` was bumped by hand (it was not bumped for the last CSS and home-page title changes). `CACHE_VERSION` is now a content hash of every published file, written by `build.py`.
- `build.py --sync-expansion` removed the Content-Security-Policy and `inline-styles.css` from the 22 generated expansion pages, and `--styles` / `--all` reordered stylesheets on all 101 tool pages. The expansion template now matches the published pages and every task is idempotent.

### Changed

- Removed the completed one-off migration tasks `--meta`, `--scripts`, `--styles`, `--enhance` and `--new-tools` from `build.py`; `--sync-expansion` now also creates missing pages.
- Added `build.py --check`, which fails when any generated file is out of date; CI runs it instead of silently regenerating files before deployment.
- Added `build.py --site`, which assembles only the published files in `_site/` and verifies that every page reference and precache entry resolves. GitHub Pages now deploys `_site/`, so tests, build tooling and documentation are no longer served.
- The build-and-test workflow now also runs on pull requests (deployment remains `main`-only), and the offline test runs against the assembled `_site/`.

## [1.2.0] - 2026-10-04

### Added

- Added the 101st tool, **Typing Speed Test**, with local English and Turkish themed word lists, accessibility-aware controls, Turkish diacritic handling, canvas speed chart, and keyboard error heat map.
- Added reusable `words/` data with 20 bilingual categories and 9,246 local entries after source-quality review, a word-list audit, offline word-list precaching, and opt-in aggregate-only typing personal bests.
- Added a published, readable [license page](https://abel0x.github.io/toolkit/license/) with the canonical Apache License 2.0 text, a download link, Turkish interface copy, a navigation shortcut, sitemap entry, and offline availability.
- Added full Firefox smoke coverage for all 101 tool pages, plus a static accessibility audit for landmarks, label references, focus order, live regions, and colour contrast; both now run before deployment.
- Added random, local, editable example starters to 40 frequently used tools, with Turkish interface copy, browser coverage, and offline precaching.
- Added a real service-worker browser test that installs the production worker at the GitHub Pages `/toolkit/` path, disconnects the server, and verifies cached tools, word lists, vendor assets, the published licence, and the 404 fallback.
- Added pinned upstream licence files and integrity checks for the self-hosted bcrypt, QR generation, and QR reading libraries.
- Added a `Content-Security-Policy` to every published page (same-origin scripts only; the 404 page's inline script is allowed by hash), enforced by the site audit.
- Added `tests/audit-regressions.mjs` and a nested-URL 404 check in the offline suite; both run in CI.
- Added `tests/tool-vectors.mjs`, which checks 33 tools against independently computed known answers in CI.
- Added a WebKit (Safari engine) smoke test of every page in a separate CI workflow.

### Changed

- Made published tool-count maintenance data-driven so static first-paint copy follows the registry automatically.
- Replaced repository-derived vocabulary and expanded English finance and legal plus Turkish finance, legal, and programming practice terms with traceable primary-source or independently curated lists reviewed against official references. Every category now records a structured production method, review date, and HTTPS source URLs, and the audit rejects ambiguous provenance and code-hosting repositories.
- Replaced anonymous typing-practice sentences with 146 source-checked literary excerpts per language: 66 base passages from 25 public-domain editions plus 80 explicitly labelled combinations, paired original Turkish translations, balanced length choices, and visible author/work attribution. The separate idiom lists contain 339 English and 331 Turkish expressions after removing synthetic combinations.
- Replaced the former hexagon mark with the new Toolkit artwork across the navigation, browser favicon, PWA icons, and README. The retained PNG icon set is sized for 32, 64, 128, 256, and 512 pixel uses.
- Updated the shared navigation generator so nested static pages, including `/license/`, resolve their assets and service worker correctly.
- Standardised radio controls and colour-input triggers with shared focus-visible states, and moved repeated legacy form layouts into reusable component classes.
- Replaced the GPL QR batch dependency and legacy QR encoder with one pinned MIT-licensed generator plus its UTF-8 adapter, shared by single and batch QR generation.
- Self-hosted fonts are now WOFF2 (516 KB → 199 KB); the offline cache is now `v78`.
- The style policy no longer allows inline styles (`style-src 'self'`): former inline styles live in `assets/css/inline-styles.css` and page stylesheets under `assets/css/tools/`.
- Typing Speed Test: net WPM counts only words typed without an error (raw WPM and CPM are unchanged). Opt-in personal bests saved under the earlier scoring are labelled as such and replaced by the next result.
- README screenshots are WebP (712 KB → 119 KB).
- The home page title is now simply “Toolkit” in English and Turkish, including its Open Graph and Twitter titles.
- Copy buttons in the bytes, unit and checksum tools use delegated listeners instead of inline handlers.

### Fixed

- Fixed translation of implicit select-option values, including sitemap change-frequency values; Turkish labels no longer leak into generated XML.
- Made JavaScript, CSS and HTML shrinking conservative around operators, literals, selectors, raw-text elements and inline whitespace. JavaScript template/ambiguous-slash suffixes and CSS custom-property/URL suffixes remain unchanged rather than being damaged by regex rewrites.
- Rebuilt the simple YAML converter to preserve nested mappings and sequences, reject duplicate keys and unsupported syntax, and round-trip quoted keys and nested JSON data. Invalid JSON-to-CSV rows now produce a translated error and clear stale output.
- Fixed typing ledger replacement edits, IME de-duplication, timer start on rejected attempts, final unfinished-error review, first-render charts, per-key heat-map rates, locale-formatted results, stored/session best selection and empty-custom-practice quick start. Added live CPM and an in-run keyboard-reachable restart.
- Preserved the internal order of multi-word terms, idioms and code snippets; finite word targets may round up to finish an entry. Extra typed glyphs now render through attributes without inserting text nodes during typing.
- Kept the selected word-count preference separate from the actual length of idiom, custom-text and error-repeat runs, so completing a phrase no longer changes or clears the selected control on the next visit.
- Fixed the typing caret staying at the expected word ending when extra characters are entered; it now follows the last visible extra glyph and moves back correctly on deletion.
- Replaced unverified medical imports and generated vocabulary: all 1,300 English medical entries now match NLM MeSH 2026 descriptor names and IDs; the Turkish list is a 546-entry editorial clinical pool. Restored spaces in English place names, completed country labels, corrected district examples, and removed synthetic programming terms.
- Removed unsupported literary attributions, corrected cited works and several Turkish translations, and added edition-linked provenance plus a read-only primary-source audit. Structural checks are explicitly distinguished from linguistic certification.
- Added conversion and typing regression suites to CI, including three repetitions of key edge cases, all-category loading and a check for zero word-stream child mutations per keystroke.
- Rebuilt the Turkish common-word pool from reviewed vocabulary, removing generated compound forms and unrelated specialist padding; cross-checked replacements against official Ministry of National Education material and current TDK spelling.
- Fixed hidden feedback panels being exposed by component display rules, aligned the Base64 input/output columns, and corrected the legacy split layout so its decorative divider no longer pushes result panels onto a new row.
- Restored the HMAC Generator action by synchronising its button identifier with the module, and added browser and DOM-contract checks for primary actions, paired text areas, hidden states, and static module-to-page element references.
- Audited the full English/Turkish interface; corrected typing-test duration labels, metadata/Open Graph copy, encoding and conversion terminology, HTTP status text, and other inaccurate Turkish labels; and added a localisation audit for dictionary conflicts, title coverage, dynamic patterns, and form-control safety.
- Prevented the translation runtime from changing functional `<option>` and non-button `<input>` values, so Turkish UI text can no longer alter a tool's selected mode or stored input.
- Improved the typing-test quick-start flow, compact word stream, selected-option feedback, Turkish copy, mobile header spacing, and hidden-action behaviour.
- Limited the typing stream to exactly three visible lines on mobile, batched caret geometry in an animation frame, and cleared pending caret/refill frame state on restart so rapid typing and repeated runs stay responsive.
- Randomised custom-text, code-snippet, Turkish keyboard-lesson, weak-key, and error-repeat practice pools; daily challenges and exact restarts remain reproducible, while **New test** now prepares a fresh sequence.
- Kept the homepage category filters on one horizontally scrollable row, so longer Turkish labels no longer leave a single category stranded on a second line.
- Restored centered homepage category filters when they fit, while preserving left-aligned horizontal scrolling on narrow screens.
- Normalised word-list practice to locale-aware lowercase unless capitalisation is enabled, while retaining natural casing for quotes, code practice, and custom text.
- Added accessible names to remaining image, colour, URL, robots, timestamp, and generated-output controls; provided a shared keyboard-focus indicator; and made every tool page expose a semantic primary heading.
- Replaced the remaining exposed browser file picker with an accessible, translated SVG file-selection control.
- Corrected the typing-test reduced-motion override, completed the shared radius token set, aligned the security policy with opt-in aggregate typing records, and hid empty image-compression output until a result exists.
- Completed Turkish coverage for the Password Strength Checker’s live feedback, legacy form placeholders and accessible controls, and dynamic count/result readouts.
- Replaced the former PBKDF2-formatted placeholder in the Bcrypt Generator with standards-compatible bcrypt hashing and verification, checked against an independent known vector and generated-hash round trips.
- Made Base64, Base32, binary, and hexadecimal conversion UTF-8-safe; preserved grapheme clusters in character reversal and counting; corrected Turkish slug and case conversion; and made base conversion exact beyond JavaScript’s safe-integer limit.
- Guaranteed every selected password character class without replacement collisions and simplified cryptographically secure Base64 token generation.
- Prevented executable markup and unsafe URL schemes in Markdown previews, escaped decoded QR text and Wi-Fi fields, and verified Turkish plus supplementary Unicode QR round trips.
- Isolated generated user content from DOM translation and stopped Open Graph previews from automatically requesting user-supplied remote image URLs.
- Limited service-worker cleanup to stale `toolkit-*` caches so activation cannot delete unrelated GitHub Pages project caches on the same origin.
- The 404 page loaded no styles or scripts and linked to missing pages when GitHub Pages served it below a subdirectory.
- Tool search on the home page and in the command palette now matches the Turkish dotted capital İ; case-insensitive line de-duplication folds İ and i together.
- The command palette showed English descriptions for 38 tools in Turkish.
- Markdown preview: multi-column tables and numbered lists render, and code, link URLs and image alt text are no longer rewritten by emphasis rules.
- Base64 to Image enables Download after a successful preview.
- File Checksum always shows the most recently selected file, and its description no longer mentions MD5.
- Image Compressor releases the previous result's memory on each run.
- Password Strength no longer claims to check breach databases.
- Text Reverser's status message names the mode in the interface language.
- Typing Speed Test: with strict Turkish diacritics turned off, only the accent is forgiven (ç↔c, İ↔I, ı↔i, …); a wrong letter case now counts as a mistake, as it does in strict mode and English.
- Typing Speed Test: characters skipped by pressing Space early now lower accuracy instead of leaving it at 100%.
- UUID Validator accepts RFC 9562 versions 6-8 and the nil and max UUIDs, and no longer labels one RFC variant as two.
- URL Builder percent-encodes path segments without double-encoding existing escapes.
- XML Formatter keeps text-only elements on one line (their text is no longer changed) and no longer splits comments or CDATA that contain `>`.
- Removed an invalid `outline-radius` declaration that browsers reported as a CSS error on every page.

## [1.1.0] - 2026-08-13

### Added

- Expanded the catalogue from 78 to **100 browser-only tools**, including AES-GCM, RSA key pairs, TOTP, certificate inspection, CSP and cURL builders, a header analyzer, cron and Unix permission helpers, CSS calculators, JSON conversion tools, a CSV viewer, Unicode inspection, time-zone and date-duration utilities, image compression, a sitemap generator, and WCAG contrast checking.
- Added a global keyboard-accessible tool finder, opened with <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>K</kbd>, plus an optional local-only recent-tools list.
- Added an English/Turkish client-side interface. English is the source and default language; an explicit language choice is persisted only in the visitor's browser.
- Added static site auditing and Firefox browser E2E coverage for the expansion-tool flows, desktop/mobile presentation, and language switching.

### Changed

- Renamed the public product to **Toolkit** and moved public repository and Pages references to `abel0x/toolkit`.
- Split the stylesheet into focused core, component, compatibility, page, and feature modules for easier maintenance.
- Centralised and regenerated tool navigation, static count copy, offline precache entries, and generated expansion-page shells through `build.py`.
- Completed Turkish coverage for shared interface text, tool descriptions, controls, placeholders, and dynamic result strings while leaving technical values such as algorithms and headers intact.

### Fixed

- Normalised shared footer behaviour and layout across existing and generated tool pages.
- Isolated browser E2E checks from service-worker precache timing so functional tests are deterministic.

## [1.0.0] - 2026-03-15

### Added

- **78 browser-based developer tools** across nine categories: Security & Crypto, Encoding & Decoding, JSON & Data, Text Tools, Web & URL, Image & QR, Code Tools, Converters, and Generators.
- A modular JavaScript architecture, with each original tool implemented in `assets/js/tools/*.js` as an IIFE module.
- A Service Worker for offline support, self-hosted fonts, locally vendored QR libraries, canonical and social metadata, responsive layouts, live search, category filters, a mega menu, and a PWA manifest.
- The stdlib-only `build.py` helper, a shared navigation partial, and browser smoke-test coverage.

[1.28.7]: https://github.com/abel0x/toolkit/compare/v1.28.6...v1.28.7
[1.28.6]: https://github.com/abel0x/toolkit/compare/v1.28.5...v1.28.6
[1.28.5]: https://github.com/abel0x/toolkit/compare/v1.28.4...v1.28.5
[1.28.4]: https://github.com/abel0x/toolkit/compare/v1.28.3...v1.28.4
[1.28.3]: https://github.com/abel0x/toolkit/compare/v1.28.2...v1.28.3
[1.28.2]: https://github.com/abel0x/toolkit/compare/v1.28.1...v1.28.2
[1.28.1]: https://github.com/abel0x/toolkit/compare/v1.28.0...v1.28.1
[1.28.0]: https://github.com/abel0x/toolkit/compare/v1.27.0...v1.28.0
[1.27.0]: https://github.com/abel0x/toolkit/compare/v1.26.0...v1.27.0
[1.26.0]: https://github.com/abel0x/toolkit/compare/v1.25.1...v1.26.0
[1.25.1]: https://github.com/abel0x/toolkit/compare/v1.25.0...v1.25.1
[1.25.0]: https://github.com/abel0x/toolkit/compare/v1.24.0...v1.25.0
[1.24.0]: https://github.com/abel0x/toolkit/compare/v1.23.0...v1.24.0
[1.23.0]: https://github.com/abel0x/toolkit/compare/v1.22.15...v1.23.0
[1.22.15]: https://github.com/abel0x/toolkit/compare/v1.22.14...v1.22.15
[1.22.14]: https://github.com/abel0x/toolkit/compare/v1.22.13...v1.22.14
[1.22.13]: https://github.com/abel0x/toolkit/compare/v1.22.12...v1.22.13
[1.22.12]: https://github.com/abel0x/toolkit/compare/v1.22.11...v1.22.12
[1.22.11]: https://github.com/abel0x/toolkit/compare/v1.22.10...v1.22.11
[1.22.10]: https://github.com/abel0x/toolkit/compare/v1.22.9...v1.22.10
[1.22.9]: https://github.com/abel0x/toolkit/compare/v1.22.8...v1.22.9
[1.22.8]: https://github.com/abel0x/toolkit/compare/v1.22.7...v1.22.8
[1.22.7]: https://github.com/abel0x/toolkit/compare/v1.22.6...v1.22.7
[1.22.6]: https://github.com/abel0x/toolkit/compare/v1.22.5...v1.22.6
[1.22.5]: https://github.com/abel0x/toolkit/compare/v1.22.4...v1.22.5
[1.22.4]: https://github.com/abel0x/toolkit/compare/v1.22.3...v1.22.4
[1.22.3]: https://github.com/abel0x/toolkit/compare/v1.22.2...v1.22.3
[1.22.2]: https://github.com/abel0x/toolkit/compare/v1.22.1...v1.22.2
[1.22.1]: https://github.com/abel0x/toolkit/compare/v1.22.0...v1.22.1
[1.22.0]: https://github.com/abel0x/toolkit/compare/v1.21.3...v1.22.0
[1.21.3]: https://github.com/abel0x/toolkit/compare/v1.21.2...v1.21.3
[1.21.2]: https://github.com/abel0x/toolkit/compare/v1.21.1...v1.21.2
[1.21.1]: https://github.com/abel0x/toolkit/compare/v1.21.0...v1.21.1
[1.21.0]: https://github.com/abel0x/toolkit/compare/v1.20.0...v1.21.0
[1.20.0]: https://github.com/abel0x/toolkit/compare/v1.19.1...v1.20.0
[1.19.1]: https://github.com/abel0x/toolkit/compare/v1.19.0...v1.19.1
[1.19.0]: https://github.com/abel0x/toolkit/compare/v1.18.0...v1.19.0
[1.18.0]: https://github.com/abel0x/toolkit/compare/v1.17.0...v1.18.0
[1.17.0]: https://github.com/abel0x/toolkit/compare/v1.16.0...v1.17.0
[1.16.0]: https://github.com/abel0x/toolkit/compare/v1.15.0...v1.16.0
[1.15.0]: https://github.com/abel0x/toolkit/compare/v1.14.1...v1.15.0
[1.14.1]: https://github.com/abel0x/toolkit/compare/v1.14.0...v1.14.1
[1.14.0]: https://github.com/abel0x/toolkit/compare/v1.13.0...v1.14.0
[1.13.0]: https://github.com/abel0x/toolkit/compare/v1.12.1...v1.13.0
[1.12.1]: https://github.com/abel0x/toolkit/compare/v1.12.0...v1.12.1
[1.12.0]: https://github.com/abel0x/toolkit/compare/v1.11.2...v1.12.0
[1.11.2]: https://github.com/abel0x/toolkit/compare/v1.11.1...v1.11.2
[1.11.1]: https://github.com/abel0x/toolkit/compare/v1.11.0...v1.11.1
[1.11.0]: https://github.com/abel0x/toolkit/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/abel0x/toolkit/compare/v1.9.2...v1.10.0
[1.9.2]: https://github.com/abel0x/toolkit/compare/v1.9.1...v1.9.2
[1.9.1]: https://github.com/abel0x/toolkit/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/abel0x/toolkit/compare/v1.8.10...v1.9.0
[1.8.10]: https://github.com/abel0x/toolkit/compare/v1.8.9...v1.8.10
[1.8.9]: https://github.com/abel0x/toolkit/compare/v1.8.8...v1.8.9
[1.8.8]: https://github.com/abel0x/toolkit/compare/v1.8.7...v1.8.8
[1.8.7]: https://github.com/abel0x/toolkit/compare/v1.8.6...v1.8.7
[1.8.6]: https://github.com/abel0x/toolkit/compare/v1.8.5...v1.8.6
[1.8.5]: https://github.com/abel0x/toolkit/compare/v1.8.4...v1.8.5
[1.8.4]: https://github.com/abel0x/toolkit/compare/v1.8.3...v1.8.4
[1.8.3]: https://github.com/abel0x/toolkit/compare/v1.8.2...v1.8.3
[1.8.2]: https://github.com/abel0x/toolkit/compare/v1.8.1...v1.8.2
[1.8.1]: https://github.com/abel0x/toolkit/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/abel0x/toolkit/compare/v1.7.6...v1.8.0
[1.7.6]: https://github.com/abel0x/toolkit/compare/v1.7.5...v1.7.6
[1.7.5]: https://github.com/abel0x/toolkit/compare/v1.7.4...v1.7.5
[1.7.4]: https://github.com/abel0x/toolkit/compare/v1.7.3...v1.7.4
[1.7.3]: https://github.com/abel0x/toolkit/compare/v1.7.2...v1.7.3
[1.7.2]: https://github.com/abel0x/toolkit/compare/v1.7.1...v1.7.2
[1.7.1]: https://github.com/abel0x/toolkit/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/abel0x/toolkit/compare/v1.6.7...v1.7.0
[1.6.7]: https://github.com/abel0x/toolkit/compare/v1.6.6...v1.6.7
[1.6.6]: https://github.com/abel0x/toolkit/compare/v1.6.5...v1.6.6
[1.6.5]: https://github.com/abel0x/toolkit/compare/v1.6.4...v1.6.5
[1.6.4]: https://github.com/abel0x/toolkit/compare/v1.6.3...v1.6.4
[1.6.3]: https://github.com/abel0x/toolkit/compare/v1.6.2...v1.6.3
[1.6.2]: https://github.com/abel0x/toolkit/compare/v1.6.1...v1.6.2
[1.6.1]: https://github.com/abel0x/toolkit/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/abel0x/toolkit/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/abel0x/toolkit/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/abel0x/toolkit/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/abel0x/toolkit/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/abel0x/toolkit/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/abel0x/toolkit/compare/v1.2.2...v1.3.0
[1.2.2]: https://github.com/abel0x/toolkit/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/abel0x/toolkit/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/abel0x/toolkit/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/abel0x/toolkit/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/abel0x/toolkit/releases/tag/v1.0.0
