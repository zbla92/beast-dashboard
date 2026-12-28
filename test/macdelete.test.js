const test = require('node:test');
const assert = require('node:assert');
const { deletesOutside } = require('../lib/macdelete');

const COPY = 'beast-mac/app-12345678';
const sh = (script, dir) => deletesOutside(['bash', '-c', script], COPY, dir);
const each = (cases, f = sh) => { for (const [script, want] of cases) assert.deepStrictEqual(f(script), want, String(script)); };

test('every way to delete a path outside the copy is found', () => {
  each([
    [['rm', '-rf', '/Users/me/Documents'], ['~/Documents']],
    [['/bin/rm', '--', '-odd', '../other'], ['~/beast-mac/other']],
    [['rmdir', '/opt/x'], ['/opt/x']],
    [['unlink', '/Users/Shared/a'], ['/Users/Shared/a']],
    [['trash', '/Users/me/a b'], ['~/a b']],
    [['find', '/Users/me/dev', '-name', '*.log', '-delete'], ['~/dev']],
    [['find', '/Users/me/dev', '-type', 'f', '-exec', 'rm', '-f', '{}', '+'], ['~/dev']],
    [['git', '-C', '/Users/me/dev/app', 'clean', '-fdx'], ['~/dev/app']],
    [['git', '-C', '/Users/me/dev/app', 'clean', '-fd', '-enode_modules'], ['~/dev/app']],
    [['rsync', '-a', '--delete', './', '/Users/me/site/'], ['~/site']],
    [['rsync', '-a', '--delete-after', './', 'host:/srv'], ['host:/srv']],
    [['rsync', '-a', '--remove-source-files', '/Users/me/in/', 'in/'], ['~/in']],
    [['rsync', '-a', '--delete', 'src/', '/Users/me/site/', '--exclude', '.git'], ['~/site']],
    [['rsync', '-a', '--delete', './', '/Users/me/site', '-e', 'ssh'], ['~/site']],
    [['git', 'worktree', 'remove', '--force', '/Users/me/wt'], ['~/wt']],
    [['sudo', '-u', 'git', 'rm', '-rf', '/x'], ['/x']],
    [['diskutil', 'reformat', 'disk4'], ['diskutil reformat disk4']],
    [['diskutil', 'eraseDisk', 'APFS', 'X', 'disk4'], ['diskutil eraseDisk APFS X disk4']],
    [['sudo', '-u', 'root', 'rm', '-rf', '/Library/x'], ['/Library/x']],
    [['env', 'A=1', 'nice', '-n', '5', 'rm', '/etc/hosts'], ['/etc/hosts']],
    [['zsh', '-lc', 'rm -rf ~/x'], ['~/x']],
  ], argv => deletesOutside(argv, COPY));
});

test('a delete inside a script is found behind any operator, loop, substitution or nested shell', () => {
  each([
    ['make && rm -rf ~/x', ['~/x']],
    ['true;rm ~/x;rm "$HOME/y"', ['~/x', '~/y']],
    ['if [ -d ~/x ]; then rm -r ~/x; fi', ['~/x']],
    ['cd ~/dev && rm -rf build', ['~/dev/build']],
    ['(cd ~/dev && rm -rf build); rm -rf build', ['~/dev/build']],
    ['cd && rm -rf *', ['~/*']],
    ['echo $(rm ~/x) `rm ~/y`', ['~/x', '~/y']],
    ['echo "$(rm ~/x)"', ['~/x']],
    ['d=~/x; rm -rf "$d"', ['~/x']],
    ['files="a /Users/me/b"; rm $files', ['~/b']],
    ['rm -rf {build,~/x}', ['~/x']],
    ['rm -rf ~/{a,b}', ['~/a', '~/b']],
    ['sh -c "bash -c \'rm ~/x\'"', ['~/x']],
    ['eval "rm ~/x"', ['~/x']],
    ['trap "rm ~/x" EXIT', ['~/x']],
    ['bash <<EOF\nrm ~/x\nEOF', ['~/x']],
    ['cat <<EOF\ndon\'t\nEOF\nrm ~/x', ['~/x']],
    ['ls > out 2>&1 & rm ~/x', ['~/x']],
    ['clean() { rm -rf ~/x; }; clean', ['~/x']],
    ['function clean { rm -rf ~/x; }; clean', ['~/x']],
    ['bash <<< "rm ~/x"', ['~/x']],
    ['pushd ~/dev; popd; rm -rf build; cd ~/dev; cd -; rm -rf build', []],
    ['case $1 in\n a) rm ~/x;;\nesac', ['~/x']],
    ['rm -rf \\\n  ~/x # why', ['~/x']],
    ['find ~/dev -name "*.o" | xargs rm', ['xargs rm']],
    ['cat list | xargs -I{} rm -f {}', ['xargs -I{} rm -f {}']],
    ['find ~/dev -name build | xargs -I{} sh -c "rm -rf {}"', ['xargs -I{} sh -c "rm -rf {}"']],
    ['find ~/dev -name .git | xargs -I % git -C % clean -fdx', ['xargs -I % git -C % clean -fdx']],
  ]);
});

test('a path that cannot be known before the command runs asks, with its text as it was written', () => {
  each([
    ['rm -rf "$DIR/x"', ['"$DIR/x"']],
    ['rm -rf ${A:-/}', ['${A:-/}']],
    ['rm -rf build/$X', ['build/$X']],
    ['cd "$DIR" && rm -rf build', ['build']],
    ['while read -r f; do rm "$f"; done < list', ['"$f"']],
    ['for f in a ~/b; do rm "$f"; done', ['"$f"']],
    ['rm -rf ~other/x', ['~other/x']],
    ['D=~/x; if true; then D=build; fi; rm -rf $D', ['$D']],
    ['D=~/x; [ -d build ] && D=build; rm -rf $D', ['$D']],
    ['cd ~; cd beast-mac/app-12345678; rm -rf *', ['*']],
    ['cd ~; cd /tmp/x && make; rm -rf *', ['*']],
  ]);
});

test('deletes in the copy, the temp folders and DerivedData do not ask', () => {
  each([
    'rm -rf build ./Pods "a b"/* {x,y}', 'rm -rf ~/beast-mac/app-12345678/build', 'rm -rf /tmp/x "$TMPDIR/y" /private/var/folders/a/b',
    'rm -rf ~/Library/Developer/Xcode/DerivedData/App-*', 'd=$(mktemp -d); trap \'rm -rf "$d"\' EXIT; rm -rf "$d"',
    'for f in a b; do rm "$f"; done', 'find . -name "*.o" -print0 | xargs -0 rm', 'find build -delete', 'git clean -fdx', 'git -C ~/dev/app clean -nd',
    'rsync -a --delete ~/in/ out/', 'cd ios && rm -rf ../build', 'echo rm -rf ~/x', 'echo "rm ~/x" # rm ~/y', 'cat <<EOF\nrm ~/x\nEOF', 'diskutil list',
    'rm -rf "${TMPDIR:-/tmp}/x"', 'd=$(mktemp -d -t foo); rm -rf "$d"', 'cd ios && cd "$(git rev-parse --show-toplevel)" && rm -rf build', 'sudo grep rm ~/x',
    'cd ~; cd /tmp/x && rm -rf *', 'cd ~; cd /tmp/x || exit 1; rm -rf *', 'set -e; cd ~; cd /tmp/x; rm -rf *', 'if [ -d x ]; then D=build; fi; rm -rf $D',
    'find . -name x -print0 | xargs -0 -n 1 -I{} rm -rf {}', 'rsync -a ~/a ~/b', 'grep -r rm ~/x', 'xcodebuild clean build', 'command -v rm',
  ].map(s => [s, []]));
  assert.deepStrictEqual(sh('rm -rf ../build', `${COPY}/ios`), []);
  assert.deepStrictEqual(sh('rm -rf ../../build', `${COPY}/ios`), ['~/beast-mac/build']);
});

test('without a copy the home folder is where a command starts, and nothing in it is free', () => {
  assert.deepStrictEqual(deletesOutside(['rm', '-rf', 'x', '/tmp/y'], ''), ['~/x']);
});

test('a broken script ends the check instead of hanging it', () => {
  for (const s of ['rm "', 'rm $(', 'rm `', '$((', 'a <<', '${', '))((', '\\', "$'", '<<E\n']) assert.ok(Array.isArray(sh(s)), s);
});
