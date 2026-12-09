#!/usr/bin/env python3
"""Write assets/js/data/gitignore-templates.js, the .gitignore Generator's
templates, from the github/gitignore repository (CC0-1.0) at a pinned commit.

    python3 _scripts/gitignore_templates.py [--from DIR]

Without --from the templates are downloaded from raw.githubusercontent.com at
COMMIT; with it they are read from DIR, a checkout or download of that commit
laid out like the repository. To update, change COMMIT (and TEMPLATES), run
the script, look over the diff, then run python3 build.py --all.
"""
import argparse
import json
import os
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTPUT = os.path.join(ROOT, 'assets', 'js', 'data', 'gitignore-templates.js')
COMMIT = '34e7fdd2349595fbbdfa2fb4958a1bd2fb0d9303'
SOURCE = 'https://raw.githubusercontent.com/github/gitignore/{commit}/{path}.gitignore'

# (path in the repository without .gitignore, name shown, group)
TEMPLATES = [
    ('C', 'C', 'languages'), ('C++', 'C++', 'languages'), ('Clojure', 'Clojure', 'languages'), ('CUDA', 'CUDA', 'languages'),
    ('Dart', 'Dart', 'languages'), ('Deno', 'Deno', 'languages'), ('Dotnet', '.NET', 'languages'), ('Elixir', 'Elixir', 'languages'),
    ('Erlang', 'Erlang', 'languages'), ('Fortran', 'Fortran', 'languages'), ('Gleam', 'Gleam', 'languages'), ('Go', 'Go', 'languages'),
    ('Haskell', 'Haskell', 'languages'), ('Java', 'Java', 'languages'), ('Julia', 'Julia', 'languages'), ('Kotlin', 'Kotlin', 'languages'),
    ('Lua', 'Lua', 'languages'), ('Nim', 'Nim', 'languages'), ('Node', 'Node', 'languages'), ('Objective-C', 'Objective-C', 'languages'),
    ('OCaml', 'OCaml', 'languages'), ('Perl', 'Perl', 'languages'), ('Python', 'Python', 'languages'), ('R', 'R', 'languages'),
    ('Ruby', 'Ruby', 'languages'), ('Rust', 'Rust', 'languages'), ('Scala', 'Scala', 'languages'), ('Swift', 'Swift', 'languages'),
    ('TeX', 'TeX / LaTeX', 'languages'), ('Zig', 'Zig', 'languages'), ('bun', 'Bun', 'languages'),
    ('Android', 'Android', 'frameworks'), ('Angular', 'Angular', 'frameworks'), ('community/JavaScript/Expo', 'Expo', 'frameworks'),
    ('Firebase', 'Firebase', 'frameworks'), ('Flutter', 'Flutter', 'frameworks'), ('Godot', 'Godot', 'frameworks'),
    ('community/Golang/Hugo', 'Hugo', 'frameworks'), ('Jekyll', 'Jekyll', 'frameworks'), ('community/Python/JupyterNotebooks', 'Jupyter Notebooks', 'frameworks'),
    ('Laravel', 'Laravel', 'frameworks'), ('Nestjs', 'NestJS', 'frameworks'), ('Nextjs', 'Next.js', 'frameworks'),
    ('community/Elixir/Phoenix', 'Phoenix', 'frameworks'), ('Qt', 'Qt', 'frameworks'), ('Rails', 'Rails', 'frameworks'),
    ('Sass', 'Sass', 'frameworks'), ('Symfony', 'Symfony', 'frameworks'), ('community/Tauri', 'Tauri', 'frameworks'),
    ('Unity', 'Unity', 'frameworks'), ('UnrealEngine', 'Unreal Engine', 'frameworks'), ('community/JavaScript/Vue', 'Vue', 'frameworks'),
    ('Drupal', 'Drupal', 'frameworks'), ('WordPress', 'WordPress', 'frameworks'),
    ('Global/Ansible', 'Ansible', 'tools'), ('Global/Archives', 'Archives', 'tools'), ('community/AWS/CDK', 'AWS CDK', 'tools'),
    ('community/Bazel', 'Bazel', 'tools'), ('CMake', 'CMake', 'tools'), ('Composer', 'Composer', 'tools'), ('Gradle', 'Gradle', 'tools'),
    ('Maven', 'Maven', 'tools'), ('community/OpenTofu', 'OpenTofu', 'tools'), ('Packer', 'Packer', 'tools'), ('Terraform', 'Terraform', 'tools'),
    ('Global/Vagrant', 'Vagrant', 'tools'), ('Global/VirtualEnv', 'virtualenv', 'tools'),
    ('Global/Cursor', 'Cursor', 'editors'), ('Global/Eclipse', 'Eclipse', 'editors'), ('Global/Emacs', 'Emacs', 'editors'),
    ('Global/JetBrains', 'JetBrains IDEs', 'editors'), ('Global/NetBeans', 'NetBeans', 'editors'), ('Global/SublimeText', 'Sublime Text', 'editors'),
    ('Global/Vim', 'Vim', 'editors'), ('VisualStudio', 'Visual Studio', 'editors'), ('Global/VisualStudioCode', 'Visual Studio Code', 'editors'),
    ('Global/Xcode', 'Xcode', 'editors'), ('Global/Zed', 'Zed', 'editors'),
    ('Global/Linux', 'Linux', 'systems'), ('Global/macOS', 'macOS', 'systems'), ('Global/Windows', 'Windows', 'systems'),
]


def read(path, source):
    if source:
        with open(os.path.join(source, f'{path}.gitignore'), encoding='utf-8', newline='') as handle:
            return handle.read()
    with urllib.request.urlopen(SOURCE.format(commit=COMMIT, path=urllib.request.quote(path)), timeout=30) as response:
        return response.read().decode('utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--from', dest='source')
    args = parser.parse_args()
    templates = []
    for path, name, group in TEMPLATES:
        text = read(path, args.source).replace('\r\n', '\n').strip('\n')
        templates.append({'id': path, 'name': name, 'group': group, 'text': text})
    data = json.dumps({'commit': COMMIT, 'templates': templates}, ensure_ascii=False, separators=(',', ':'))
    with open(OUTPUT, 'w', encoding='utf-8') as handle:
        handle.write(f'/* Generated by _scripts/gitignore_templates.py from github/gitignore at {COMMIT[:7]}\n'
                     '   (https://github.com/github/gitignore, CC0-1.0). Do not edit by hand. */\n'
                     f'window.TOOLKIT_GITIGNORE = {data};\n')
    print(f'Wrote {len(templates)} templates to {os.path.relpath(OUTPUT, ROOT)}.')


if __name__ == '__main__':
    main()
