use strict;
use warnings;
use POSIX ':sys_wait_h';
use File::Path 'make_path';
use File::Temp 'tempdir';

my ($source, $mode, $dir, $job, @cmd) = @ARGV;
my $SILENT = 75;
my $beat = time;

sub note { print STDERR "bd-mac: $_[0]\n" }
sub put { my ($file, $text) = @_; open(my $h, '>', "$file.new") or die "$file: $!\n"; print $h $text; close $h; rename "$file.new", $file }
sub get { open(my $h, '<', $_[0]) or return ''; local $/; my $t = <$h>; defined $t ? $t : '' }
sub code { my $c = shift; $c & 127 ? 128 + ($c & 127) : $c >> 8 }

sub start {
  my $pid = fork;
  die "fork: $!\n" unless defined $pid;
  return $pid if $pid;
  setpgrp(0, 0) if $mode eq 'run';
  $SIG{PIPE} = 'DEFAULT';
  open(STDIN, '<', '/dev/null');
  exec { 'caffeinate' } 'caffeinate', '-i', @cmd or note("cannot start caffeinate: $!");
  POSIX::_exit(127);
}

sub cancelled {
  my $in = ''; vec($in, 0, 1) = 1;
  if (select($in, undef, undef, 0.05) > 0) { return 1 unless sysread(STDIN, my $b, 4096); $beat = time }
  return time - $beat > $SILENT;
}

sub stop {
  my $group = shift;
  kill 'TERM', -$group;
  for (1 .. 30) { waitpid(-1, WNOHANG); return unless kill 0, -$group; select(undef, undef, undef, 0.1) }
  kill 'KILL', -$group;
}

sub leave {
  my $c = shift;
  note('the command itself ended with 255') if $c == 255;
  exit $c;
}

if ($mode eq 'job') {
  setpgrp(0, 0);
  put("$job/pid", $$);
  chdir $dir or die "$dir: $!\n";
  my $pid = start();
  waitpid($pid, 0);
  put("$job/exit", code($?));
  exit 0;
}

$SIG{PIPE} = 'IGNORE';
$ENV{LANG} ||= 'en_US.UTF-8';
my $shell = $ENV{SHELL} || '/bin/zsh';
my $login = '';
eval {
  local $SIG{ALRM} = sub { die "slow\n" };
  my $pid = open(my $h, '-|') // die;
  if (!$pid) { setpgrp(0, 0); open(STDIN, '<', '/dev/null'); open(STDERR, '>', '/dev/null'); exec($shell, '-ilc', 'echo "bd-path:$PATH"') or POSIX::_exit(127) }
  alarm 8;
  my $ok = eval { while (<$h>) { $login = $1 if /^bd-path:(.+)$/ } 1 };
  alarm 0;
  kill 'KILL', -$pid unless $ok;
  close $h;
};
$ENV{PATH} = join ':', grep { length } $login, '/opt/homebrew/bin', '/usr/local/bin', $ENV{PATH};

chdir $ENV{HOME} or die "home: $!\n";
if (length $dir) { make_path($dir); chdir $dir or do { note("cannot open $dir on the Mac: $!"); exit 1 } }
$dir = POSIX::getcwd();

if ($mode eq 'run') {
  my $pid = start();
  setpgrp($pid, $pid);
  until (waitpid($pid, WNOHANG) == $pid) { if (cancelled()) { stop($pid); exit 143 } }
  leave(code($?));
}

$job = tempdir('bd-mac.XXXXXX', TMPDIR => 1);
my $label = "beast-dash.bd-mac.$$";
my $domain = "gui/$<";
put("$job/args", join("\0", $source, 'job', $dir, $job, @cmd));
put("$job/boot", 'open(my $h, "<", shift) or die; local $/; @ARGV = split(/\0/, <$h>, -1); { local $/ = "\n"; eval $ARGV[0]; die $@ if $@ }');
my %safe = ('&' => '&amp;', '<' => '&lt;', '>' => '&gt;');
my $xml = sub { my $t = shift; $t =~ s/([&<>])/$safe{$1}/g; "<string>$t</string>" };
put("$job/job.plist", '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>'
  . '<key>Label</key>' . $xml->($label)
  . '<key>ProgramArguments</key><array>' . join('', map { $xml->($_) } '/usr/bin/perl', "$job/boot", "$job/args") . '</array>'
  . '<key>EnvironmentVariables</key><dict><key>PATH</key>' . $xml->($ENV{PATH}) . '<key>LANG</key>' . $xml->($ENV{LANG}) . '</dict>'
  . '<key>StandardOutPath</key>' . $xml->("$job/out") . '<key>StandardErrorPath</key>' . $xml->("$job/err")
  . '<key>AbandonProcessGroup</key><true/><key>RunAtLoad</key><true/></dict></plist>');
put("$job/$_", '') for 'out', 'err';
note('the screen of the Mac is locked; if signing waits or fails, unlock it') if `ioreg -n Root -d1 -a 2>/dev/null` =~ /CGSSessionScreenIsLocked<\/key>\s*<true/;

my $clean = sub { system("launchctl bootout $domain/$label 2>/dev/null"); system('rm', '-rf', $job) };
my $refusal = `launchctl bootstrap $domain '$job/job.plist' 2>&1`;
if ($?) { $refusal =~ s/\s+/ /g; $clean->(); note("--gui needs someone logged in on the Mac's screen: $refusal"); exit 1 }

my %from = ("$job/out" => \*STDOUT, "$job/err" => \*STDERR);
my %file;
for (keys %from) { open($file{$_}, '<', $_) or die "$_: $!\n" }
my $copy = sub { for my $f (keys %from) { while (sysread($file{$f}, my $b, 65536)) { syswrite($from{$f}, $b) } } };
my $began = time;
while (1) {
  my $end = get("$job/exit");
  my $pid = get("$job/pid");
  my $dead = $pid ? !kill(0, $pid) : time - $began > 30;
  $end = get("$job/exit") if $dead;
  $copy->();
  if (length $end) { $clean->(); leave($end) }
  if ($dead) { stop($pid) if $pid; $clean->(); note('the command was ended from outside; was someone logged out of the Mac?'); exit 1 }
  if (cancelled()) { $pid ||= get("$job/pid"); stop($pid) if $pid; $clean->(); exit 143 }
}
