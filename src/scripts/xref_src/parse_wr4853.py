import pdfplumber,sys,json,re
pdf=pdfplumber.open(sys.argv[1])
out=[];bad=[]
for pi,pg in enumerate(pdf.pages):
    W=pg.extract_words(x_tolerance=1.5,y_tolerance=2)
    hs=sorted([w for w in W if w['text']=='REPLACING'],key=lambda w:w['x0'])
    if not hs: continue
    hy=max(w['bottom'] for w in hs)+1
    sugg=sorted([w for w in W if w['text']=='SUGGESTED'],key=lambda w:w['x0'])
    cat=sorted([w for w in W if w['text'] in('CATEGORY',)],key=lambda w:w['x0'])
    nam=sorted([w for w in W if w['text']=='COMPANY' and w['top']<hy+2],key=lambda w:w['x0'])
    parts=sorted([w for w in W if w['text']=='PART' and abs(w['top']-hs[0]['top'])<3],key=lambda w:w['x0'])
    for i,h in enumerate(parts):
        x0=h['x0']-8; xs=sugg[i]['x0']-13; xc=cat[i]['x0']-9; xn=nam[i]['x0']-10
        xe=parts[i+1]['x0']-8 if i+1<len(parts) else pg.width
        foot=pg.height-40
        ws=[w for w in W if w['top']>hy and w['bottom']<foot and x0<=w['x0']<xe]
        def colof(w):
            x=w['x0']
            return 0 if x<xs else 1 if x<xc else 2 if x<xn else 3
        lines={}
        for w in ws:
            c=colof(w); k=(c,round((w['top']+w['bottom'])/2))
            lines.setdefault(k,[]).append(w)
        L=[(c,y,' '.join(x['text'] for x in sorted(v,key=lambda x:x['x0']))) for (c,y),v in lines.items()]
        # merge near-equal y within same column
        cats=sorted([l for l in L if l[0]==2],key=lambda l:l[1])
        anchors=[{'y':y,'cat':t,'c':{0:[],1:[],3:[]}} for _,y,t in cats]
        if not anchors: continue
        for c,y,t in sorted(L,key=lambda l:l[1]):
            if c==2: continue
            a=min(anchors,key=lambda a:abs(a['y']-y))
            if abs(a['y']-y)>14: bad.append((pi+1,c,y,t)); 
            a['c'][c].append((y,t))
        for a in anchors:
            part=' '.join(t for y,t in a['c'][0]); rep=' '.join(t for y,t in a['c'][1]); name=' '.join(t for y,t in a['c'][3])
            rep=re.sub(r'-\s+','-',rep)
            out.append({"p":pi+1,"part":part,"repl":[x.strip() for x in rep.split(',') if x.strip()],"cat":a['cat'],"brand":name})
json.dump(out,open(sys.argv[2],'w'),indent=0)
print(len(out),'rows; far lines',len(bad),file=sys.stderr)
for b in bad[:20]: print(b,file=sys.stderr)
