#!/usr/bin/env python3
"""Validate schemas and assert that dangerous staging mutations fail policy checks."""
import argparse,copy,json,pathlib,subprocess,tempfile
p=argparse.ArgumentParser();p.add_argument('--lint',required=True);p.add_argument('--guard',required=True);a=p.parse_args()
root=pathlib.Path(__file__).resolve().parent
subprocess.run([a.lint,'--format','json','--regions','ap-southeast-2','--template',*[str(root/x) for x in ['foundation.json','origin.json','edge.json']]],check=True)
base=json.loads((root/'foundation.json').read_text())
def check(data,expect_pass):
 with tempfile.NamedTemporaryFile(mode='w',suffix='.json') as f:
  json.dump(data,f);f.flush()
  r=subprocess.run([a.guard,'validate','--rules',str(root/'security.guard'),'--data',f.name,'--output-format','json'],capture_output=True,text=True)
  if (r.returncode==0)!=expect_pass: raise RuntimeError('Infrastructure security-policy regression')
check(base,True)
for key,value in [('PubliclyAccessible',True),('StorageEncrypted',False),('ManageMasterUserPassword',False),('BackupRetentionPeriod',0),('DeletionProtection',False),('BackupRetentionPeriod',2),('MultiAZ',True)]:
 d=copy.deepcopy(base);d['Resources']['Database']['Properties'][key]=value;check(d,False)
d=copy.deepcopy(base);d['Metadata']['StagingOnly']=False;check(d,False)
d=copy.deepcopy(base);d['Resources']['Host']['Properties']['MetadataOptions']['HttpTokens']='optional';check(d,False)
d=copy.deepcopy(base);d['Resources']['HostIngress']['Properties'].pop('SourceSecurityGroupId');d['Resources']['HostIngress']['Properties']['CidrIp']='0.0.0.0/0';check(d,False)
edge=json.loads((root/'edge.json').read_text());check(edge,True)
d=copy.deepcopy(edge);d['Resources']['NoCache']['Properties']['CachePolicyConfig']['MaxTTL']=3600;check(d,False)
d=copy.deepcopy(edge);d['Resources']['Distribution']['Properties']['DistributionConfig']['DefaultCacheBehavior']['ViewerProtocolPolicy']='allow-all';check(d,False)
print('Schema validation and 12 negative infrastructure security probes passed.')
