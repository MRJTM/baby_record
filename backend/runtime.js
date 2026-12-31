// One registry per message. Application tools are private by default. A model
// sees only the explicitly granted subset of tools with a public schema.
export function createRuntime() {
  const registry=new Map(), cache=new Map(), results=new Map();
  function add(name,execute,{description,properties={},limit=1}={}) {
    if (registry.has(name)) throw new Error('duplicate tool');
    const keys=Object.keys(properties);
    const spec=description && {type:'function',function:{name,description,
      parameters:{type:'object',properties,required:keys,additionalProperties:false}}};
    registry.set(name,{execute,properties,keys,spec,limit,used:0});
  }
  async function call(name,args={}) {
    const entry=registry.get(name);
    if (!entry || !args || typeof args!=='object' || Array.isArray(args) ||
        entry.keys.length!==Object.keys(args).length) throw new Error('invalid tool');
    // All current schemas use required short strings, either enums or dates.
    const values=entry.keys.map(key=>{
      const value=args[key], rule=entry.properties[key];
      if (!Object.hasOwn(args,key) || rule.type!=='string' || typeof value!=='string' ||
          value.length>80 || (rule.enum && !rule.enum.includes(value))) throw new Error('invalid argument');
      return value;
    });
    const key=JSON.stringify([name,...values]);
    if (!cache.has(key)) {
      if (entry.used>=entry.limit) throw new Error('tool limit');
      entry.used++;
      cache.set(key,Promise.resolve().then(()=>entry.execute(args)).then(result=>{
        results.set(name,result);
        return result;
      }));
    }
    return cache.get(key);
  }
  async function plan({messages,names,complete,accept,done}) {
    const allowed=new Set(names.filter(n=>registry.get(n)?.spec));
    const tools=Array.from(allowed,n=>registry.get(n).spec);
    const turns=structuredClone(messages);
    for (let round=0;round<3;round++) {
      const m=await complete(turns,round<2?tools:[]);
      if (!m.tool_calls?.length) {
        const answer=accept?.(m.content?.trim());
        if (answer) return answer;
        if (round!==0) break;
        turns[0].content+='\n请先调用相关工具核对，不能凭空回答。没有指定统计日期时默认今天。';
        continue;
      }
      if (round===2 || !Array.isArray(m.tool_calls) || m.tool_calls.length>4) break;
      turns.push({role:'assistant',content:m.content||'',tool_calls:m.tool_calls});
      for (const request of m.tool_calls) {
        let result;
        try {
          const {name,arguments:raw}=request.function;
          if (!allowed.has(name) || typeof raw!=='string' || raw.length>512) throw new Error();
          result=await call(name,JSON.parse(raw));
        } catch {
          result={error:'查询不可用，请核对工具、日期和权限。不得猜测结果。'};
        }
        turns.push({role:'tool',tool_call_id:request.id,content:JSON.stringify(result)});
      }
      const final=done?.();
      if (final) return final;
    }
  }
  return {add,call,plan,has:name=>results.has(name),result:name=>results.get(name)};
}
