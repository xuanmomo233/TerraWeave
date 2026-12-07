const namespacePattern=/^[a-z0-9_.-]+$/;
const pathPattern=/^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/;

export function resourceLocation(value){
 const parts=value.split(':');
 const [namespace,name]=parts.length===1?['minecraft',parts[0]]:parts;
 if(parts.length>2||!namespacePattern.test(namespace)||!pathPattern.test(name)||namespace.includes('..')||namespace==='.'||
    name.includes('..')||name.split('/').includes('.'))throw Error('无效的资源名称 '+value);
 return {namespace,name};
}

export function resourcePath(category,id,extension){
 const {namespace,name}=resourceLocation(id);
 return namespace+'/'+category+'/'+name+extension;
}
