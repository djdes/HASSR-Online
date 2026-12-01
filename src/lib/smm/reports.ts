export function bestHours(posts: {sentAt:Date|null;clicks:number}[]) {
  const hours = new Map<number,{posts:number;clicks:number}>();
  for (const p of posts) {
    if (!p.sentAt) continue;
    const hour=(p.sentAt.getUTCHours()+3)%24;
    const row=hours.get(hour) ?? {posts:0,clicks:0}; row.posts++; row.clicks+=p.clicks; hours.set(hour,row);
  }
  return [...hours].filter(([,r])=>r.posts>=5 && r.clicks>=20).map(([hour,r])=>({hour,...r,clicksPerPost:r.clicks/r.posts})).sort((a,b)=>b.clicksPerPost-a.clicksPerPost);
}

export function reportGroups(rows: {campaign:string|null;rubric:string|null;channel:string;clicks:number;registrations:number}[], key:"campaign"|"rubric"|"channel") {
  const groups=new Map<string,{name:string;posts:number;clicks:number;registrations:number}>();
  for(const row of rows){const name=row[key]??"Без метки";const group=groups.get(name)??{name,posts:0,clicks:0,registrations:0};group.posts++;group.clicks+=row.clicks;group.registrations+=row.registrations;groups.set(name,group);}
  return [...groups.values()].sort((a,b)=>b.clicks-a.clicks);
}
