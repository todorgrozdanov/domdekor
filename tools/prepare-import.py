"""Owner-run CSV/JSON cleaning before NestJS staging. Standard library only."""
import argparse
import base64
import csv
import json
from pathlib import Path

CITIES={'skopje':('Скопје','1000'),'bitola':('Битола','7000'),'ohrid':('Охрид','6000'),'tetovo':('Тетово','1200'),'kumanovo':('Куманово','1300'),'prilep':('Прилеп','7500'),'shtip':('Штип','2000'),'veles':('Велес','1400'),'strumica':('Струмица','2400')}
def clean_contact(p):
    for key in ('name','phone','email','city','street','postal','locality'):
        if isinstance(p.get(key),str):p[key]=p[key].strip()
    if p.get('email'):p['email']=p['email'].lower()
    if p.get('phone'):p['phone']=''.join(c for c in p['phone'] if c not in ' -()')
    if p.get('city','').lower() in CITIES:
        p['city'],post=CITIES[p['city'].lower()]
        if not p.get('postal'):p['postal']=post
    return p
def prepare(source:Path,images:Path|None=None):
    if source.suffix.lower()=='.csv':
        with source.open(encoding='utf-8-sig',newline='') as f: raw=list(csv.DictReader(f))
        data=[]
        for r in raw:
            payload=json.loads(r['payload']) if r.get('payload') else {k:r.get(k,'') for k in ('sku','name','category','color','size')}
            if not r.get('payload'):
                payload.update(price=float(r.get('price',0)),onHand=int(r.get('onHand',0)),damaged=int(r.get('damaged') or 0),image_url=r.get('image_url') or '/static/vase.svg')
                if r.get('imageFile'):payload['imageFile']=r['imageFile']
            data.append({'entity':r.get('entity') or 'product','sourceKey':r.get('sourceKey',''),'payload':payload})
    else:data=json.loads(source.read_text(encoding='utf-8-sig'))['rows']
    seen={};output=[];removed=0;errors=[]
    for n,r in enumerate(data,1):
        r['sourceKey']=str(r.get('sourceKey','')).strip();p=r.get('payload',{})
        for k in ('name','description','category','color','size','sku'):
            if isinstance(p.get(k),str):p[k]=p[k].strip()
        if p.get('sku'):p['sku']=p['sku'].upper()
        if r.get('entity')=='customer':clean_contact(p)
        if r.get('entity')=='order':
            clean_contact(p.get('customer',{}))
            for i in p.get('items',[]):i['sku']=str(i.get('sku','')).strip().upper()
        if p.get('imageFile'):
            if not images:errors.append(f'Row {n}: --images-dir required for imageFile')
            else:
                img=(images/p.pop('imageFile')).resolve()
                if not img.is_relative_to(images.resolve()) or not img.is_file() or img.suffix.lower() not in ('.jpg','.jpeg','.png','.webp'):
                    errors.append(f'Row {n}: invalid local image file')
                elif img.stat().st_size>500_000:errors.append(f'Row {n}: use upload for photographs larger than 500 kB')
                else:p['imageData']=base64.b64encode(img.read_bytes()).decode('ascii')
        key=(r.get('entity'),r['sourceKey'])
        if not key[1]:errors.append(f'Row {n}: missing stable sourceKey')
        if key in seen:
            if seen[key]==r:removed+=1;continue
            errors.append(f'Row {n}: conflicting duplicate sourceKey {key[1]}');continue
        seen[key]=r;output.append(r)
    return {'rows':output},{'inputRows':len(data),'outputRows':len(output),'identicalDuplicatesRemoved':removed,'errors':errors,'requiresOwnerApproval':True}
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('source',type=Path);parser.add_argument('output',type=Path);parser.add_argument('--images-dir',type=Path);args=parser.parse_args()
    result,report=prepare(args.source,args.images_dir)
    if args.source.resolve()==args.output.resolve():parser.error('Output must differ from the source export.')
    args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    args.output.with_suffix('.check.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({k:v for k,v in report.items() if k!='errors'},ensure_ascii=True))
    raise SystemExit(1 if report['errors'] else 0)
