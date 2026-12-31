#!/usr/bin/env python3
"""Root-only host setup. Input is a protected local config with secret ARNs, never secret values."""
import hashlib,json,os,pathlib,shlex,subprocess,sys,urllib.parse

def run(args,**kwargs):
    return subprocess.run(args,check=True,**kwargs)

def main():
    if os.geteuid()!=0: raise RuntimeError('Root is required for the host install')
    cfg=json.loads(pathlib.Path(sys.argv[1]).read_text())
    region=cfg['region']
    def secret(arn):
        r=run(['aws','secretsmanager','get-secret-value','--secret-id',arn,'--region',region,'--output','json'],capture_output=True,text=True)
        return json.loads(r.stdout)['SecretString']
    app_secret=secret(cfg['appSecretArn'])
    db_password=secret(cfg['runtimeSecretArn'])
    origin_secret=secret(cfg['originSecretArn'])
    if any(not s.isalnum() or len(s)!=64 for s in [app_secret,db_password,origin_secret]):
        raise RuntimeError('Unexpected secret encoding')
    release=pathlib.Path('/opt/hostelmate/releases')/cfg['releaseId']
    if not release.is_dir() or release.is_symlink(): raise RuntimeError('Release missing')
    current=pathlib.Path('/opt/hostelmate/current')
    if current.exists() and not current.is_symlink(): raise RuntimeError('Unexpected current path')
    temp=current.with_name('current.next')
    if temp.is_symlink(): temp.unlink()
    temp.symlink_to(release);temp.replace(current)
    env={
        'APP_ENV':'production','NODE_ENV':'production','HOST':'127.0.0.1','PORT':'3000',
        'APP_SECRET':app_secret,'DATABASE_URL':urllib.parse.urlunsplit(('postgresql','hostelmate_runtime:'+urllib.parse.quote(db_password,safe='')+'@'+cfg['dbHost']+':5432','/hostelmate','','')),
        'DB_CA_FILE':'/opt/hostelmate/rds-ca.pem','PUBLIC_ORIGIN':cfg['publicOrigin'],
        'TRUSTED_PROXIES':'127.0.0.1/32,10.42.10.0/24,10.42.11.0/24',
        'EMAIL_PROVIDER':'ses','EMAIL_FROM':cfg['senderEmail'],'AWS_REGION':region,
        'DEV_MAILBOX_ENABLED':'false','DATA_DIR':'/var/lib/hostelmate'
    }
    # Optional, so a host config without them writes exactly the same file as before.
    if cfg.get('collegeNetworks'): env['COLLEGE_NETWORKS']=','.join(cfg['collegeNetworks'])
    if cfg.get('emailMaxPerSecond'): env['EMAIL_MAX_PER_SECOND']=str(cfg['emailMaxPerSecond'])
    protected=pathlib.Path('/etc/hostelmate');protected.mkdir(mode=0o700,exist_ok=True)
    envfile=protected/'app.env'
    envfile.write_text(''.join(k+'='+shlex.quote(v)+'\n' for k,v in env.items()));envfile.chmod(0o600)
    # Nothing below prints or passes a secret as a command-line argument.
    nginx='''user nginx;
worker_processes auto;
error_log /var/log/nginx/error.log crit;
pid /run/nginx.pid;
events { worker_connections 1024; }
http {
  map_hash_bucket_size 128;
  access_log off;
  server_tokens off;
  client_max_body_size 16k;
  map $http_x_hostelmate_origin $origin_ok { default 0; "ORIGIN_SECRET" 1; }
  map $http_cloudfront_forwarded_proto $https_ok { default 0; https 1; }
  # CloudFront supplies the viewer address as IP:port. Extract the IP ourselves so IPv4, [IPv6]:port and
  # unbracketed IPv6:port (phone networks are often IPv6) are all understood. Only the private ALB peers
  # may be the sender, and the header is then written into XFF (replacing anything the viewer sent).
  geo $remote_addr $peer_ok {
    default 0;
    10.42.10.0/24 1;
    10.42.11.0/24 1;
  }
  map $http_cloudfront_viewer_address $viewer_ip {
    default "";
    "~^(?<v4>(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])[.]){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])):[0-9]{1,5}$" $v4;
    "~^[[](?<v6b>(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4})[]]:[0-9]{1,5}$" $v6b;
    "~^(?<v6u>(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}):[0-9]{1,5}$" $v6u;
  }
  geo $viewer_ip $viewer_bad {
    default 0;
    10.42.0.0/16 1;
    127.0.0.0/8 1;
    ::1 1;
  }
  upstream hostelmate { server 127.0.0.1:3000; }
  server {
    listen 80 default_server;
    server_name _;
    location = /api/health {
      proxy_pass http://hostelmate;
      proxy_set_header Host $host;
    }
    location / {
      if ($origin_ok = 0) { return 403; }
      if ($https_ok = 0) { return 426; }
      if ($peer_ok = 0) { return 403; }
      if ($viewer_ip = "") { return 403; }
      if ($viewer_bad = 1) { return 403; }
      proxy_pass http://hostelmate;
      proxy_http_version 1.1;
      proxy_set_header Connection "";
      proxy_set_header Host $http_host;
      proxy_set_header X-Forwarded-For $viewer_ip;
      proxy_set_header X-Forwarded-Proto https;
      proxy_set_header X-Forwarded-Host "";
      proxy_set_header Forwarded "";
      proxy_set_header X-Real-IP "";
      proxy_set_header X-Hostelmate-Origin "";
      proxy_buffering off;
      proxy_request_buffering off;
      proxy_cache off;
      gzip off;
      proxy_read_timeout 75s;
      proxy_send_timeout 75s;
    }
  }
}
'''.replace('ORIGIN_SECRET',origin_secret)
    npath=pathlib.Path('/etc/nginx/nginx.conf');npath.write_text(nginx);npath.chmod(0o600)
    logs=pathlib.Path('/var/log/hostelmate');logs.mkdir(mode=0o700,exist_ok=True)
    unit='''[Unit]
Description=Hostel Mate staging API
After=network-online.target
Wants=network-online.target
[Service]
Type=simple
User=hostelmate
Group=hostelmate
WorkingDirectory=/opt/hostelmate/current
EnvironmentFile=/etc/hostelmate/app.env
ExecStart=/opt/node/bin/node --import tsx apps/api/src/server.ts
Restart=on-failure
RestartSec=5
TimeoutStopSec=30
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/var/lib/hostelmate
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
StandardOutput=append:/var/log/hostelmate/api.log
StandardError=append:/var/log/hostelmate/api.log
[Install]
WantedBy=multi-user.target
'''
    pathlib.Path('/etc/systemd/system/hostelmate.service').write_text(unit)
    cw={'agent':{'region':region},'logs':{'logs_collected':{'files':{'collect_list':[{'file_path':'/var/log/hostelmate/api.log','log_group_name':cfg['appLogGroup'],'log_stream_name':'{instance_id}/api'}]}}}}
    cwfile=protected/'cloudwatch.json';cwfile.write_text(json.dumps(cw))
    run(['nginx','-t'],capture_output=True)
    run(['systemctl','daemon-reload'])
    run(['systemctl','enable','--now','hostelmate'])
    run(['systemctl','restart','hostelmate'])
    run(['systemctl','enable','--now','nginx'])
    run(['systemctl','reload','nginx'])
    run(['/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl','-a','fetch-config','-m','ec2','-c','file:'+str(cwfile),'-s'],capture_output=True)
    print('Production app, private proxy and redacted log forwarding configured.')

if __name__=='__main__':
    try: main()
    except Exception:
        # Subprocess command diagnostics can contain sensitive paths/config values. Keep the operator
        # message fixed; inspect individual non-secret service checks rather than dumping configuration.
        print('Host installation failed; inspect service and dependency status.',file=sys.stderr)
        sys.exit(1)
