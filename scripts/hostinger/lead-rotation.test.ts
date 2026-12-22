import { describe, expect, it } from 'vitest';
import { enquiryOwner } from '../../deploy/hostinger/mysql/public-enquiry.mjs';
import { rotateLead } from '../../deploy/hostinger/mysql/lead-rotation.mjs';
import { createLead } from '../../deploy/hostinger/mysql/leads.mjs';

const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222', c='33333333-3333-4333-8333-333333333333';
const staff=[c,a,b].map(id=>({id}));
function fixture(){
  let state='{}', snapshot=state, fail=false;
  const leads=[{phone:'+91 98765 43210',email:'Test@example.org',assigned_to:c}];
  const connection={
    async execute(sql:string, params:string[]=[]){
      if(sql.startsWith('SELECT value FROM app_settings')) return [[{value:state}]];
      if(sql.startsWith('UPDATE app_settings')) state=params[0];
      if(sql.includes('FROM hostinger_sessions')) return [[{id:'44444444-4444-4444-8444-444444444444'}]];
      if(sql.startsWith('SELECT role')) return [[{role:'super_admin'}]];
      if(sql.startsWith('SELECT p.id')) return [staff];
      if(sql.includes('FROM leads ORDER BY')) return [leads];
      if(sql.startsWith('INSERT INTO leads') && fail) throw new Error('insert failed');
      if(sql.includes('FROM leads l WHERE')) return [[{id:params[0]}]];
      return [[]];
    },
    async beginTransaction(){snapshot=state;}, async rollback(){state=snapshot;},async commit(){},release(){}
  };
  return {connection, pool:{async getConnection(){return connection;}}, fail(){fail=true;}, last(){return state;}};
}
const input={name:'New',phone:'8123456789',email:null,city:null,project_type:'other',budget:null,status:'new',source:null,notes:null,next_follow_up:null};
const token='x'.repeat(43);
describe('Lead rotation',()=>{
  it('wraps independently of existing counts',async()=>{
    const {connection}=fixture();
    for(const id of [a,b,c,a,b,c]) expect(await enquiryOwner(connection,null,null)).toBe(id);
  });
  it('same phone or email keeps original owner without using a turn',async()=>{
    const {connection}=fixture();
    expect(await enquiryOwner(connection,'8123456789',null)).toBe(a);
    expect(await enquiryOwner(connection,'9876543210',null)).toBe(c);
    expect(await enquiryOwner(connection,null,' TEST@EXAMPLE.ORG ')).toBe(c);
    expect(await enquiryOwner(connection,null,null)).toBe(b);
  });
  it('skips unavailable staff and leaves an empty pool alone',async()=>{
    const {connection}=fixture();
    expect(await rotateLead(connection,staff)).toBe(a);
    expect(await rotateLead(connection,[])).toBeNull();
    expect(await rotateLead(connection,[{id:c}])).toBe(c);
    expect(await rotateLead(connection,staff)).toBe(a);
  });
  it('manual and duplicate CRM leads leave the shared turn unchanged',async()=>{
    const db=fixture();
    await createLead(db.pool,token,{...input,assigned_to:b});
    await createLead(db.pool,token,{...input,phone:'9876543210',assigned_to:a});
    expect(db.last()).toBe('{}');
    await createLead(db.pool,token,input);
    expect(await enquiryOwner(db.connection,null,null)).toBe(b);
  });
  it('rolls back a failed creation',async()=>{
    const db=fixture(); db.fail();
    await expect(createLead(db.pool,token,input)).rejects.toThrow('insert failed');
    expect(await enquiryOwner(db.connection,null,null)).toBe(a);
  });
});
