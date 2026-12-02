# Pixel icon source for src/shared/pxicons.ts: draws 16x16 grids of palette letters.
# Run: python scripts/pixel-icons.py  (writes icons.json + sheet.png preview in the cwd; paste grids into pxicons.ts)
import json, sys
from PIL import Image
PAL = {
 'o':'#2b2335','W':'#ffffff','c':'#fff4d8','C':'#f1dfb4','g':'#c9c4cf','G':'#8a8494',
 'r':'#e5493f','R':'#ff8a72','d':'#a3283a','n':'#5fbf45','N':'#a6e05a','v':'#2f7d3a',
 'b':'#3d7be0','B':'#8cc6ff','i':'#27408f','y':'#ffd23f','Y':'#fff09a','O':'#f39a2e',
 'p':'#ff8fc0','P':'#9b6be0','L':'#c9a8ff','m':'#8a5a33','w':'#c98d52','t':'#3fbfae','T':'#9ff0e0',
}
class G:
  def __init__(s): s.g=[['.']*16 for _ in range(16)]
  def px(s,x,y,c):
    if 0<=x<16 and 0<=y<16: s.g[y][x]=c
  def rect(s,x0,y0,x1,y1,fill,out='o'):
    for y in range(y0,y1+1):
      for x in range(x0,x1+1):
        s.px(x,y,out if out and (x in(x0,x1) or y in(y0,y1)) else fill)
  def rrect(s,x0,y0,x1,y1,fill,out='o'):
    s.rect(x0,y0,x1,y1,fill,out)
    for x,y in((x0,y0),(x1,y0),(x0,y1),(x1,y1)): s.px(x,y,'.')
    if out:
      for x,y in((x0+1,y0+1),(x1-1,y0+1),(x0+1,y1-1),(x1-1,y1-1)): s.px(x,y,out)
  def hl(s,x0,x1,y,c):
    for x in range(x0,x1+1): s.px(x,y,c)
  def vl(s,x,y0,y1,c):
    for y in range(y0,y1+1): s.px(x,y,c)
  def circ(s,cx,cy,r,fill,out='o'):
    for y in range(16):
      for x in range(16):
        d=((x-cx)**2+(y-cy)**2)**.5
        if d<=r-0.5: s.px(x,y,fill)
        elif d<=r+0.5 and out: s.px(x,y,out)
  def rows(s,x0,y0,rows):
    for j,row in enumerate(rows):
      for i,ch in enumerate(row):
        if ch!=' ': s.px(x0+i,y0+j,ch)
  def out(s): return [''.join(r) for r in s.g]

I={}
# tomato
g=G(); g.circ(7.5,9,6.6,'r')
g.rows(0,0,['','       vv v','      vNNvNv','        vv'])
g.rows(3,5,['RR','RRR','R'])
g.rows(9,13,['  d','ddd']); g.px(12,11,'d'); g.px(12,12,'d');g.px(11,13,'d')
I['focus']=g.out()
# stopwatch
g=G(); g.circ(7.5,9,6.4,'c'); g.hl(6,9,0,'o'); g.rows(6,1,['oyyo']); g.vl(7,2,2,'o');g.vl(8,2,2,'o')
g.rows(12,2,['oo','oyo',' o'])
g.circ(7.5,9,4.6,'c','C')
g.vl(7,5,9,'o'); g.hl(8,10,9,'r'); g.px(7,9,'r')
I['timer']=g.out()
# clipboard with check
g=G(); g.rrect(2,2,13,15,'w'); g.rect(4,4,11,13,'c',None)
g.rows(5,1,['oooooo','oGggGo']); g.hl(5,10,3,'o')
g.rows(4,6,['       n','      nn','n    nn','nn  nn',' nnnn','  nn'])
g.hl(4,9,13,'g')
I['tasks']=g.out()
# stacked flashcards
g=G(); g.rrect(4,1,14,11,'L'); g.hl(6,12,3,'W'); g.rrect(1,4,11,14,'c')
g.rows(3,6,[' pp pp','ppppppp','ppppppp',' ppppp','  ppp','   p'])
I['cards']=g.out()
# notepad with pencil
g=G(); g.rrect(1,2,11,15,'c'); g.hl(2,10,3,'y'); g.hl(2,10,4,'y'); g.hl(1,11,5,'o')
for y in (7,9,11,13): g.hl(3,8,y,'g')
g.rows(8,4,['     oo','    obo','   oBbo','  oBbo','  obo',' oyo','oCo','oo'])
I['notes']=g.out()
# heart with pulse (med calc)
g=G()
g.rows(0,1,['  oooo  oooo',' oRRrro orrrro','oRRrrrrorrrrrro','oRrrrrrrrrrrrro','orrrrrrrrrrrrro','orrrrrWrrrrrrro','oWWrrWrWrrWWWWo','orrWWrrrWWrrrro',' orrrrrrrWrrrro','  orrrrrrrrrro','   orrrrrrrro','    orrrrrro','     orrrro','      orro','       oo'])
I['calc']=g.out()
# convert: two arrows
g=G()
g.rows(1,1,['      o','      oo','ooooooobo','obbbbbbbbo','oBBBBBBBbbo','ooooooobbo','      obo','      oo'])
g.rows(1,7,['    oo','   oOo','  oOOooooooo',' oOOyyyyyyyo','  oOOOOOOOOo','   oOoooooooo'.rstrip('o')+'oo','    oo'])
I['convert']=g.out()
# graduation cap (exams)
g=G()
g.rows(0,2,['       oo','     ooiioo','   ooiiiiiioo',' ooiiiiiiiiiioo','oiiiiiiBiiiiiiio',' ooiiiiiiiiiioo','  ooooiiiiooyo','   oiioooooiyo','   oiiiiiiiioyo','   oiiiiiiiio yo','    oooooooo  yo','              yy'])
I['countdown']=g.out()
# rain cloud (sounds)
g=G()
g.rows(0,1,['     oooo','    oWWWWoo',' oooWWWWWWWo','oWWWWWWWWWWWoo','oWWWWWWWWWWWWWo','oWWWWWWWWWWWWWo','ogWWWWWWWWWWWgo',' oggggggggggggo','  oooooooooooo','','   B   B   B','  B   B   B','','    B   B   B','   B   B   B'])
I['sounds']=g.out()
# treasure chest (vault)
g=G()
g.rows(0,2,['  oooooooooooo',' owwwwwwwwwwwwo','owmwwwwwwwwwwmwo','owmwwwwwwwwwwmwo','oyyyyyyooyyyyyyo','oyyyyyoYyoyyyyyo','owmwwwoyyowwwmwo','owmwwwwoowwwwmwo','owmwwwwwwwwwwmwo','owmwwwwwwwwwwmwo','oyyyyyyyyyyyyyyo',' oooooooooooooo'])
I['vault']=g.out()
# paint palette (studio)
g=G()
g.rows(0,2,['    oooooo','  oowwwwwwoo',' owwrrwwbbwwo','owwwrrwwbbwwwo','owyywwwwwwnnwo','owyywwooowwnnwo','owwwwwo  owwwwo',' owwwwwoooowpwwo',' owwwwwwwwwppwo','  owwwwwwwwwwo','   oowwwwwwoo','     oooooo'])
I['studio']=g.out()
# pdf doc
g=G()
g.rows(1,0,['ooooooooo','oWWWWWWWoo','oWWWWWWWoWo','oWggggWWoWWo','oWWWWWWWooooo','oWggggggWWWWo','oWWWWWWWWWWWo','oWggggggggWWo','oWWWWWWWWWWWo','orrrrrrrrrrro','orWWrrWWrWWWo','orWrWrWrWrWro'[:0]+'orWrWrWrWrWro','orWWrrWrWrWWo','orWrrrWrWrWro','orWrrrWWrrWro','ooooooooooooo'])
I['pdf']=g.out()
# calendar
g=G(); g.rrect(1,3,14,15,'W'); g.rect(1,3,14,6,'r'); g.hl(2,13,4,'R'); g.px(1,3,'.');g.px(14,3,'.');g.px(2,3,'o');g.px(13,3,'o')
g.rows(3,1,['oo      oo','oGo    oGo','oGo    oGo'.replace('G','g')])
for yy in (8,11): 
  for xx in (3,6,9,12): g.rect(xx-0,yy,xx+1,yy+1,'g',None)
g.rect(9,11,10,12,'b',None)
I['calendar']=g.out()
# toolbox
g=G()
g.rows(0,1,['    oooooooo','    oGo  oGo','    oGo  oGo','ooooooooooooooo','orrrrrrrrrrrrro','oRRRRRRRRRRRRRo','orrrrrooorrrrro','oooooooyoooooooo'[:15],'orrrrrooorrrrro','orrrrrrrrrrrrro','orrrrrrrrrrrrro','odddddddddddddo','ooooooooooooooo'])
I['toolbox']=g.out()


# bell
g=G(); g.rows(0,1,['       oo','      oyyo','    ooyyyyoo','   oyYyyyyyyo','   oyYyyyyyyo','   oyYyyyyyyo','  oyYyyyyyyyyo','  oyyyyyyyyyyo',' oyyyyyyyyyyyyo',' oOOOOOOOOOOOOo','  oooooooooooo','      oOOo','       oo'])
I['bell']=g.out()
# pin
g=G(); g.rows(0,1,['      oooo','     orRrro','    orRrrrro','    orrrrrro','     orrrro','      oddo','     oddddo','    oooooooo','       oo','       oG','       oG','       oo'])
g.rows(0,1,['']); I['pin']=g.out()
# flame
g=G(); g.rows(0,0,['       o','      oro','     orro','    orrro  o','    orrrro oro','   orrOrrrorro','   orrOOrrrrro','  orrOyOOrrrro','  orrOyyOOrrro','  orOyyYyOOrro','  orOyYYYyOrro','  orOyYYYyOrro','   orOyyyyOro','    ooooooo'])
I['flame']=g.out()
# sparkle
g=G(); g.rows(0,0,['       o','      oyo','      oyo','     oyYyo','  oooyYWYyooo',' oyyyYWWWYyyyo','  oooyYWYyooo','     oyYyo','      oyo','      oyo','       o','            o','           oyo','            o'])
I['sparkle']=g.out()
# wave (ocean)
import math
g=G(); g.circ(7.5,7.5,7,'B')
for x in range(16):
  y1=6+round(1.3*math.sin(x*0.75)); y2=10+round(math.sin(x*0.75+2.2))
  for y in range(16):
    if g.g[y][x] in ('B',):
      if y==y1: g.g[y][x]='W'
      elif y>y1 and y==y2: g.g[y][x]='B'
      elif y>y2: g.g[y][x]='i'
      elif y>y1: g.g[y][x]='b'
I['wave']=g.out()
# fan (swirl)
g=G(); g.circ(7.5,7.5,7,'B')
for y in range(16):
  for x in range(16):
    if g.g[y][x]=='B':
      dx,dy=x-7.5,y-7.5; r=(dx*dx+dy*dy)**.5; a=math.atan2(dy,dx)
      if r<1.6: g.g[y][x]='G'
      elif math.sin(3*(a+r*0.28))>0.15: g.g[y][x]='W'
I['fan']=g.out()
# moon
g=G(); g.rows(0,1,['     ooooo','   ooYYYYoo','  oYYYYYoo','  oYYYYo','  oYYYo','  oYYYo','  oYYYo','  oYYYYo','  oyYYYYoo','   oyyYYYYoo','    ooyyyyyyo','      oooooo'])
g.px(12,3,'W'); g.px(13,6,'y')
I['moon']=g.out()
# noise tiles
for name,c1,c2 in (('noiseW','W','g'),('noiseP','p','L'),('noiseB','w','m')):
  g=G(); g.circ(7.5,7.5,7,c1)
  for y in range(16):
    for x in range(16):
      if g.g[y][x]==c1 and (x*7+y*13+x*y)%5==0: g.g[y][x]=c2
  I[name]=g.out()
# leaf
g=G(); g.rows(0,1,['          ooo','       oooNNo','     ooNNNNNo','    oNNNNNnno','   oNNNNnnnno','   oNNNnnnnno','  oNNnnnnvno','  oNnnnnvnno','  onnnnvnno','  onnnvnno',' ovvvvooo','ov ooo','o'])
I['leaf']=g.out()

# folder
g=G(); g.rows(0,2,[' ooooo',
'oOOOOOo',
'oOOOOOOoooooooo',
'oOOOOOOOOOOOOOOo',
'oOyyyyyyyyyyyyyo',
'oyYYYYYYYYYYYYyo',
'oyYyyyyyyyyyyyyo',
'oyyyyyyyyyyyyyyo',
'oyyyyyyyyyyyyyyo',
'oyyyyyyyyyyyyyyo',
'oOOOOOOOOOOOOOOo',
' oooooooooooooo'])
I['folder']=g.out()
# open book
g=G(); g.rows(0,2,[' ooooo    ooooo',
'oWWWWWo  oWWWWWo',
'oWggggWooWggggWo',
'oWWWWWWooWWWWWWo',
'oWggggWooWggggWo',
'oWWWWWWooWWWWWWo',
'oWgggWWooWggggWo',
'oWWWWWWooWWWWWWo',
'oWWWWWWooWWWWWWo',
'obbbbbbWWbbbbbbo',
'oiiiiiiiiiiiiiio',
' oooooooooooooo'])
I['book']=g.out()
# target
g=G(); g.circ(7.5,7.5,7,'W'); g.circ(7.5,7.5,5.2,'r',None); g.circ(7.5,7.5,3.6,'W',None); g.circ(7.5,7.5,2,'r',None)
I['target']=g.out()
# scissors
g=G()
for t in range(9):
  for (x,y) in ((3+t,1+t),(12-t,1+t)):
    for dx,dy in ((-1,0),(1,0),(0,-1),(0,1)):
      if g.g[min(15,y+dy)][max(0,min(15,x+dx))]=='.': g.px(x+dx,y+dy,'o')
for t in range(9):
  g.px(3+t,1+t,'g' if t<5 else 'G'); g.px(12-t,1+t,'W' if t<5 else 'G')
g.circ(4,12,3,'r'); g.circ(11,12,3,'r')
g.circ(4,12,1.1,'o',None); g.circ(11,12,1.1,'o',None)
g.px(7,8,'Y'); g.px(8,8,'Y')
I['scissors']=g.out()
for k,v in I.items():
  assert len(v)==16 and all(len(r)==16 for r in v),k
json.dump(I,open('icons.json','w'))
S=8; names=list(I); im=Image.new('RGBA',(len(names)*(16*S+16),16*S+40),(29,35,48,255))
light=Image.new('RGBA',(len(names)*(16*S+16),16*S),(255,253,247,255))
for n,k in enumerate(names):
  for y,row in enumerate(I[k]):
    for x,ch in enumerate(row):
      if ch in PAL:
        c=PAL[ch]; col=tuple(int(c[i:i+2],16) for i in (1,3,5))+(255,)
        for a in range(S):
          for b in range(S):
            im.putpixel((n*(16*S+16)+8+x*S+a,8+y*S+b),col)
im.save('sheet.png')
