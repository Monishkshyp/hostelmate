#!/usr/bin/env python3
"""Read-only inventory. Write operational IDs outside Git; never fetch secret values."""
import argparse,datetime,json,pathlib,subprocess
p=argparse.ArgumentParser();p.add_argument('--aws',required=True);p.add_argument('--profile',default='hostelmate');p.add_argument('--output',required=True);a=p.parse_args()
region='ap-southeast-2'
def aws(*args,where=region):
 r=subprocess.run([a.aws,*args,'--profile',a.profile,'--region',where,'--output','json','--no-cli-pager'],capture_output=True,text=True)
 if r.returncode: return {'unavailable':True,'exit':r.returncode}
 return json.loads(r.stdout or '{}')
account=aws('sts','get-caller-identity')['Account']
result={'capturedAtUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'region':region,'stacks':{},'retainedResources':[]}
for name in ['hostelmate-staging-foundation','hostelmate-staging-free','hostelmate-staging-origin','hostelmate-staging-edge']:
 s=aws('cloudformation','describe-stacks','--stack-name',name)
 if s.get('unavailable'):continue
 stack=s['Stacks'][0];resources=aws('cloudformation','list-stack-resources','--stack-name',name).get('StackResourceSummaries',[])
 result['stacks'][name]={'id':stack['StackId'],'status':stack['StackStatus'],'resources':[{k:r[k] for k in ['LogicalResourceId','PhysicalResourceId','ResourceType','ResourceStatus'] if k in r} for r in resources]}
 result['retainedResources'].extend([r for r in result['stacks'][name]['resources'] if r['ResourceStatus']=='DELETE_SKIPPED'])
ids={r.get('PhysicalResourceId') for s in result['stacks'].values() for r in s['resources'] if r['ResourceType']=='AWS::EC2::Instance' and r.get('PhysicalResourceId')}
result['attachedVolumes']=[]
for instance in ids:
 data=aws('ec2','describe-instances','--instance-ids',instance)
 for reservation in data.get('Reservations',[]):
  for host in reservation.get('Instances',[]):
   result['attachedVolumes'].extend({'instanceId':instance,'volumeId':d['Ebs']['VolumeId'],'deleteOnTermination':d['Ebs']['DeleteOnTermination']} for d in host.get('BlockDeviceMappings',[]) if 'Ebs' in d)
result['databases']=[]
for s in result['stacks'].values():
 for r in s['resources']:
  if r['ResourceType']=='AWS::RDS::DBInstance' and r.get('PhysicalResourceId'):
   data=aws('rds','describe-db-instances','--db-instance-identifier',r['PhysicalResourceId'])
   for db in data.get('DBInstances',[]):result['databases'].append({k:db[k] for k in ['DBInstanceIdentifier','DBInstanceArn','DBInstanceStatus','BackupRetentionPeriod','DeletionProtection','PubliclyAccessible','StorageEncrypted','MasterUserSecret','Endpoint'] if k in db})
result['budget']=aws('budgets','describe-budget','--account-id',account,'--budget-name','HostelMate-Staging-Monthly-Gross-Usage',where='us-east-1')
result['budgetNotifications']=aws('budgets','describe-notifications-for-budget','--account-id',account,'--budget-name','HostelMate-Staging-Monthly-Gross-Usage',where='us-east-1')
out=pathlib.Path(a.output).resolve();repo=pathlib.Path(__file__).resolve().parents[3]
if repo==out or repo in out.parents:raise SystemExit('Inventory must stay outside source control')
out.parent.mkdir(parents=True,exist_ok=True);out.write_text(json.dumps(result,indent=2)+'\n');out.chmod(0o600)
print('Operational resource inventory saved; no secret values collected.')
