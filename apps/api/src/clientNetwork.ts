import net from 'node:net';

/** Requests allowed per visitor network in ten minutes. `college` applies only to the configured COLLEGE_NETWORKS. */
export const NETWORK_WINDOW_MS=600_000;
export const NETWORK_LIMITS={
 otpRequest:{other:60,college:1500},
 otpVerify:{other:200,college:3000},
 login:{other:300,college:3000},
} as const;

/** IPv4-mapped IPv6 (`::ffff:192.0.2.1`) is the same visitor as the IPv4 address; a zone suffix is not part of the address. */
function plain(ip:string){
 const bare=ip.split('%')[0],mapped=/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
 return mapped?mapped[1]:bare;
}
/**
 * The name per-IP limits count under. One IPv6 device can pick any address in its /64, so the whole /64 is one visitor.
 * IPv4 addresses count individually, exactly as before.
 */
export function visitorNetwork(ip:string){
 const address=plain(ip);
 if(net.isIP(address)!==6)return address;
 // The URL parser gives one canonical lower-case spelling, with at most one "::".
 const [head,tail]=new URL(`http://[${address}]`).hostname.slice(1,-1).split('::'),left=head?head.split(':'):[],right=tail?tail.split(':'):[];
 const groups=tail===undefined?left:[...left,...Array(8-left.length-right.length).fill('0'),...right];
 return groups.slice(0,4).join(':')+'::/64';
}

function parse(cidr:string){
 const [ip,bits,...extra]=cidr.split('/'),family=net.isIP(ip),full=family===4?32:128,n=bits===undefined?full:Number(bits);
 return !family||extra.length||(bits!==undefined&&!/^\d{1,3}$/.test(bits))||n>full?null:{ip,family,bits:n,type:family===4?'ipv4' as const:'ipv6' as const};
}
// The server only ever sees a college's public address, so an internal one here is always a mistake.
const internal=new net.BlockList();
for(const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.168.0.0',16],['224.0.0.0',3]] as const)internal.addSubnet(ip,bits,'ipv4');
export function validateCollegeNetworks(cidrs:string[]){
 for(const cidr of cidrs){
  const p=parse(cidr);
  if(!p||p.bits<(p.family===4?16:32))throw new Error('COLLEGE_NETWORKS requires explicit addresses or CIDRs no wider than /16 (IPv4) or /32 (IPv6)');
  if(p.family===4?internal.check(p.ip,'ipv4'):!/^[23]/i.test(p.ip)||p.ip.indexOf(':')!==4)throw new Error('COLLEGE_NETWORKS must be the public addresses the college uses on the internet, not internal ones');
 }
}
/** Says whether an address belongs to the college. With nothing configured, nobody gets the higher limits. */
export function collegeNetworks(cidrs:string[]=[]){
 const list=new net.BlockList();
 for(const cidr of cidrs){const p=parse(cidr)!;list.addSubnet(p.ip,p.bits,p.type);}
 return (ip:string)=>{const address=plain(ip),family=net.isIP(address);return family!==0&&list.check(address,family===4?'ipv4':'ipv6');};
}
