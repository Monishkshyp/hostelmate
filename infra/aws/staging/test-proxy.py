#!/usr/bin/env python3
"""Exercise the installer Nginx configuration on isolated loopback ports; requires nginx/root."""
import ast, http.server, json, pathlib, socket, subprocess, tempfile, threading, urllib.error, urllib.request

def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]

def main():
    source=pathlib.Path(__file__).with_name('host-install.py').read_text()
    tree=ast.parse(source)
    assignment=next(n for n in ast.walk(tree) if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='nginx' for t in n.targets))
    template=assignment.value.func.value.value
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200);self.end_headers()
            self.wfile.write(json.dumps({'ip':self.headers.get('X-Forwarded-For')}).encode())
        def log_message(self,*args): pass
    upstream=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
    thread=threading.Thread(target=upstream.serve_forever,daemon=True);thread.start()
    listener=port()
    with tempfile.TemporaryDirectory(prefix='hm-proxy-test-') as directory:
        root=pathlib.Path(directory);root.chmod(0o755)
        conf=template.replace('ORIGIN_SECRET','fictional-origin').replace('listen 80 default_server;',f'listen 127.0.0.1:{listener} default_server;').replace('127.0.0.1:3000',f'127.0.0.1:{upstream.server_port}').replace('/run/nginx.pid',str(root/'nginx.pid')).replace('/var/log/nginx/error.log',str(root/'error.log'))
        # Simulate the ALB's trusted socket using this isolated loopback listener.
        conf=conf.replace('10.42.10.0/24 1;','127.0.0.1/32 1;')
        path=root/'nginx.conf';path.write_text(conf)
        subprocess.run(['nginx','-t','-c',str(path)],check=True,capture_output=True)
        subprocess.run(['nginx','-c',str(path)],check=True,capture_output=True)
        def hit(address=None,origin='fictional-origin',spoof='198.51.100.77',proto='https'):
            headers={'X-Hostelmate-Origin':origin,'CloudFront-Forwarded-Proto':proto,'X-Forwarded-For':spoof}
            if address is not None:headers['CloudFront-Viewer-Address']=address
            try:
                with urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{listener}/test',headers=headers),timeout=3) as r:return r.status,json.load(r)
            except urllib.error.HTTPError as e:return e.code,None
        try:
            assert hit('203.0.113.9:43210')==(200,{'ip':'203.0.113.9'})
            assert hit('[2001:db8::9]:43210')==(200,{'ip':'2001:db8::9'})
            # CloudFront may send IPv6 without brackets; phone networks are often IPv6-only.
            assert hit('2001:db8::9:43210')==(200,{'ip':'2001:db8::9'})
            assert hit('2401:4900:1a2b:3c4d::1:43210')==(200,{'ip':'2401:4900:1a2b:3c4d::1'})
            assert hit('2401:4900:1a2b:3c4d:1:2:3:4:43210')==(200,{'ip':'2401:4900:1a2b:3c4d:1:2:3:4'})
            assert hit('203.0.113.9:43210',spoof='198.51.100.77, 192.0.2.4')==(200,{'ip':'203.0.113.9'})
            for value in [None,'garbage','999.1.1.1:1234','10.42.10.9:1234','127.0.0.1:1234','[::1]:1234','::1:1234','203.0.113.9','[2001:db8::9]']:
                assert hit(value)[0]==403,value
            assert hit('203.0.113.9:43210',origin='wrong')[0]==403
            assert hit('203.0.113.9:43210',proto='http')[0]==426
            print('PASS: IPv4/IPv6 attribution, forged XFF, missing/malformed/private viewer, origin key and HTTPS checks')
        finally:
            subprocess.run(['nginx','-c',str(path),'-s','quit'],check=True,capture_output=True)
    upstream.shutdown();upstream.server_close()

if __name__=='__main__':main()
