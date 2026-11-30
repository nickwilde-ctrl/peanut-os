# Macht das uebersetzte T3-Hub-CSS fuer Safari unter iOS 12 tauglich (von PEANUT, liest/schreibt nur hub/css/app.css).
#  - flex "gap" gibt es erst ab iOS 14.1: Abstaende als Rand an den Kindern nachbauen (nur fuer alte Safaris)
#  - margin-inline/padding-inline/-block erst ab iOS 14.1: in links/rechts bzw. oben/unten umschreiben
#  - aspect-ratio erst ab iOS 15: Liste fuer das Hilfsskript (Hoehe per JavaScript) ausgeben
import sys,re,json
p=sys.argv[1];css=open(p,encoding='utf-8').read()

def logical(m):
    prop,side,val=m.group(1),m.group(2),m.group(3).strip()
    parts=val.split()
    a=parts[0];b=parts[1] if len(parts)>1 else parts[0]
    s1,s2=('left','right') if side=='inline' else ('top','bottom')
    if prop=='inset':return '%s: %s;\n  %s: %s;'%(s1,a,s2,b)
    return '%s-%s: %s;\n  %s-%s: %s;'%(prop,s1,a,prop,s2,b)
css,nlog=re.subn(r'\b(margin|padding|inset)-(inline|block):\s*([^;}]+);',logical,css)

blocks=re.findall(r'([^{}]+)\{([^{}]*)\}',css)
disp={}
for sel,body in blocks:
    m=re.search(r'(?:^|[;\s])display:\s*([a-z-]+)',body)
    if m:
        for s in sel.split(','):disp[s.strip()]=m.group(1)
out=[];aspect=[]
for sel,body in blocks:
    sel=sel.strip()
    if sel.startswith('@') or not sel:continue
    am=re.search(r'aspect-ratio:\s*([0-9.]+)\s*(?:/\s*([0-9.]+))?',body)
    if am:aspect.append([sel,float(am.group(1))/float(am.group(2) or 1)])
    gm=re.search(r'(?:^|[;\s])(?:gap|column-gap|row-gap):\s*([^;]+);',body)
    if not gm:continue
    m=re.search(r'display:\s*([a-z-]+)',body)
    d=m.group(1) if m else None
    if not d:
        ds=set(disp.get(s.strip()) for s in sel.split(','))
        d='flex' if 'flex' in ds or 'inline-flex' in ds else None
    if d not in('flex','inline-flex'):continue
    g=gm.group(1).split();row=g[0];col=g[1] if len(g)>1 else g[0]
    column=re.search(r'flex-direction:\s*column|flex-flow:\s*column',body) is not None
    wrap=re.search(r'flex-wrap:\s*wrap|flex-flow:[^;]*\bwrap',body) is not None
    parts=[s.strip() for s in sel.split(',')]
    if wrap:
        out.append(','.join(s+' > *' for s in parts)+'{margin-right:%s;margin-bottom:%s}'%(col,row))
    elif column:
        out.append(','.join(s+' > * + *' for s in parts)+'{margin-top:%s}'%row)
    else:
        out.append(','.join(s+' > * + *' for s in parts)+'{margin-left:%s}'%col)
css+='\n/* PEANUT: Abstaende fuer Safari ohne flex-gap (iOS 12) */\n@supports not (inset:0){\n'+'\n'.join(out)+'\n}\n'
open(p,'w',encoding='utf-8').write(css)
json.dump(aspect,open(p.replace('app.css','aspect.json'),'w'))
print('Logische Raender umgeschrieben:',nlog,'| Flex-Abstaende nachgebaut:',len(out),'| Seitenverhaeltnisse:',len(aspect))
