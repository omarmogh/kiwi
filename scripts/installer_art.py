# Renders Kiwiti's NSIS installer bitmaps (pixel art, Duolingo-style mascot).
# Run: python scripts/installer_art.py src-tauri/icons
import sys
from PIL import Image
out = sys.argv[1]
O="#1f3d1a"
PAL={"o":O,"G":"#8fd63a","H":"#c9f27c","S":"#62b030","D":"#3f8a26","Y":"#c2ea6c","N":"#93d6c4","R":"#ec3b3f","L":"#ff8a7a","r":"#9e2130","k":"#171717","P":"#f39ab8","E":"#ffffff","O":"#f5a03c","T":"#4fae6a","U":"#3e88bc","F":"#a9959f"}
WAVE=["........................",".......oooooo...........",".....ooHHHGGGoo.........","....oHHGGGGGGGGo........","...oHGGGGGGGGGGooo......","...oGGGGGGGGGGGRLRo.....","oooNGGGGGGGooGGRRRRo....","oSooNGGGGGoGGoGRRRRRo...","oSDSooGGGGPPGGGRRRRRo...",".oSDSSoGGGGGGGkorrRRo...","..oSDSSoGGGGGkkoorRo....","...oSDSoPkkkkoorro......","...ooSSoGGGGGYYo........","..oSSooGGGGGYYYYo.......","..oSDSGGGGGGYYYYo.......","..oSDSSGGGGGYYYYo.......",".oTSDSDSGGGGYYYYo.......",".oTTSDSDGGGGYYYo........","oTTUoSDSGGGYYYo.........","oTUo.oSSGGGGoo..........","oUo...oFFoFFo...........",".o......................"]
PEEK=["........................",".......oooooo...........",".....ooHHHGGGoo.........","....oHHGGGGGGGGo........","...oHGGGGGGOOGGooo......","...oGGGGGGOkEOGRLRo.....","..oNGGGGGGOkkOGRRRRo....","..oNNGGGGGOkkOGRRRRRo...","..oNNGGGGGGOOGGRRRRRo...","..oNNGGGGGGGGGkrooRRo...","...oNGGGGGGGGkkrroRo....","...oPPPPPkkkkooo.o......","...oPPPGGGGGGYYo........","..oSSGGGGGGGYYYYo.......","..oSDSGGGGGGYYYYo......."]
def hx(c): return tuple(int(c[i:i+2],16) for i in (1,3,5))
CREAM=hx("#fffaf0"); DOT=hx("#efe5cf"); INK=hx("#2b2335"); EDGE=hx("#d9cba8")
def paper(w,h):
    im=Image.new("RGB",(w,h),CREAM); px=im.load()
    for y in range(4,h,8):
        for x in range(4,w,8): px[x,y]=DOT
    return im
def rect(im,x,y,w,h,c):
    px=im.load()
    for j in range(max(0,y),min(im.height,y+h)):
        for i in range(max(0,x),min(im.width,x+w)): px[i,j]=c
def sprite(im,rows,x,y,s,pal=PAL,flip=False):
    for r,row in enumerate(rows):
        for c,ch in enumerate(row):
            if ch in pal:
                cc=len(row)-1-c if flip else c
                rect(im,x+cc*s,y+r*s,s,s,hx(pal[ch]))
# 5x7 pixel letters for the bubble
FONT={"H":["X...X","X...X","X...X","XXXXX","X...X","X...X","X...X"],"I":["XXX",".X.",".X.",".X.",".X.",".X.","XXX"],"!":["X","X","X","X","X",".","X"],"'":["X","X",".",".",".",".","."],"M":["X...X","XX.XX","X.X.X","X.X.X","X...X","X...X","X...X"],"K":["X...X","X..X.","X.X..","XX...","X.X..","X..X.","X...X"],"W":["X...X","X...X","X...X","X.X.X","X.X.X","XX.XX","X...X"]," ":["..","..","..","..","..","..",".."]}
def text(im,s,x,y,sc,c):
    for ch in s:
        g=FONT[ch]
        for r,row in enumerate(g):
            for i,v in enumerate(row):
                if v=="X": rect(im,x+i*sc,y+r*sc,sc,sc,c)
        x+=(len(g[0])+1)*sc
    return x
def textw(s,sc): return sum((len(FONT[c][0])+1)*sc for c in s)-sc
def bubble(im,x,y,w,h,tailx):
    rect(im,x+2,y,w-4,h,INK); rect(im,x,y+2,w,h-4,INK); rect(im,x+1,y+1,w-2,h-2,INK)
    rect(im,x+2,y+2,w-4,h-4,CREAM)
    rect(im,x+4,y+h,w-6,3,EDGE)  # hard pixel shadow
    # tail: a stepped pixel triangle pointing down at Kiwiti
    for i in range(7):
        rect(im,tailx,y+h-2+i,12-2*i if i<6 else 2,1,INK)
        if i<5: rect(im,tailx+2,y+h-2+i,max(0,8-2*i),1,CREAM)
# ---- sidebar 164x314 (welcome / finish pages)
sb=paper(164,314)
# ground: grass strip + soil with pixel steps
rect(sb,0,262,164,52,hx("#e9dfc8")); rect(sb,0,258,164,6,hx("#5fbf45")); rect(sb,0,256,164,2,INK)
for x in range(0,164,12): rect(sb,x,252,4,4,hx("#5fbf45")); rect(sb,x,250,4,2,INK)
for x in range(6,164,16): rect(sb,x,276+(x%3)*8,4,4,EDGE)
# Kiwiti waving, scale 5 (120px), feet on the grass
sprite(sb,WAVE,18,256-21*5,5)
# Brand on top, then a speech bubble in a clean font (no hand-drawn letters).
from PIL import ImageDraw, ImageFont
F="C:/Windows/Fonts/"
def font(name,size):
    try: return ImageFont.truetype(F+name,size)
    except OSError: return ImageFont.load_default()
d=ImageDraw.Draw(sb)
def centre(t,y,f,c):
    w=d.textlength(t,font=f); d.text(((164-w)/2,y),t,font=f,fill=c)
centre("Kiwiti",10,font("segoeuib.ttf",30),hx("#3f9a36"))
centre("Your desk buddy",50,font("segoeuib.ttf",13),INK)
bubble(sb,22,84,120,40,70)
centre("Hi! I'm Kiwiti.",93,font("segoeuib.ttf",15),INK)
sb.save(out+"/installer-sidebar.bmp")
# ---- header 150x57: Kiwiti peeking up from the bottom-right edge
hd=paper(150,57)
rect(hd,0,55,150,2,EDGE)
sprite(hd,PEEK,150-24*3-4,57-15*3+1,3)
hd.save(out+"/installer-header.bmp")
print("ok")
