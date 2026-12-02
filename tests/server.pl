#!/usr/bin/perl
# Minimal static file server for the ferro-toggle acceptance harness.
# Zero dependencies beyond Perl core. Serves only files under the repository
# root, with no directory traversal, then exits on SIGTERM/Ctrl-C.
use strict;
use warnings;
use File::Spec;
use Cwd ();
use Socket;

my $port = $ARGV[0] || 8123;
# Optional explicit root: `perl server.pl PORT ROOT`. Otherwise the repo root
# (the parent of this script's directory). abs_path resolves symlinks so the
# traversal check can't be fooled by a symlinked temp directory.
my $root = $ARGV[1]
  ? Cwd::abs_path($ARGV[1])
  : Cwd::abs_path(File::Spec->catdir((File::Spec->splitpath(File::Spec->rel2abs(__FILE__)))[1], '..'));

my %types = (
  '.html' => 'text/html; charset=utf-8',
  '.js'   => 'text/javascript; charset=utf-8',
  '.css'  => 'text/css; charset=utf-8',
  '.json' => 'application/json',
  '.webp' => 'image/webp',
  '.png'  => 'image/png',
  '.svg'  => 'image/svg+xml',
);

socket(my $srv, PF_INET, SOCK_STREAM, getprotobyname('tcp')) or die "socket: $!";
setsockopt($srv, SOL_SOCKET, SO_REUSEADDR, pack('l', 1));
bind($srv, sockaddr_in($port, INADDR_ANY)) or die "bind $port: $!";
listen($srv, 16) or die "listen: $!";
print "serving $root on http://127.0.0.1:$port\n";
$| = 1;

local $SIG{TERM} = sub { exit 0 };
local $SIG{INT}  = sub { exit 0 };
$SIG{PIPE} = 'IGNORE';  # a headless client disconnecting early must not kill the server

while (accept(my $cli, $srv)) {
  my $req = '';
  recv($cli, $req, 8192, 0);
  my ($path) = $req =~ m{^GET\s+([^\s?]+)};
  $path = '/' unless defined $path;
  $path =~ s/%([0-9A-Fa-f]{2})/chr(hex($1))/ge;

  my $code = 200;
  my $body = '';
  my $ctype = 'application/octet-stream';
  my $rel = File::Spec->catpath('', File::Spec->canonpath($path), '');
  my $file = File::Spec->catfile($root, split('/', $rel));
  if ($path eq '/') { $file = File::Spec->catfile($root, 'index.html'); }
  my $inside = File::Spec->abs2rel($file, $root);
  if ($inside =~ m{(^|[\\/])\.\.([\\/]|$)} || !-f $file) {
    $code = 404; $body = 'not found'; $ctype = 'text/plain';
  } else {
    my ($ext) = $file =~ /(\.[^.]+)$/;
    $ctype = $types{lc($ext // '')} || 'application/octet-stream';
    open(my $fh, '<:raw', $file) or ($code, $body, $ctype) = (404, 'not found', 'text/plain');
    if ($code == 200) { local $/; $body = <$fh>; close $fh; }
  }
  my $reason = $code == 200 ? 'OK' : 'Not Found';
  my $head = "HTTP/1.1 $code $reason\015\012"
    . "Content-Type: $ctype\015\012"
    . "Content-Length: " . length($body) . "\015\012"
    . "Connection: close\015\012\015\012";
  eval { print $cli $head, $body; };  # client may have gone away already
  close $cli;
}
