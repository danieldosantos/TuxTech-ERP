#!/usr/bin/env python3
"""Remove earlier byte-identical top-level CSS rules, retaining cascade order."""
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent

def consolidate(source):
    depth=0; quote=None; comment=False; escape=False; start=0; rules=[];i=0
    while i<len(source):
        ch=source[i]
        if comment:
            if source[i:i+2]=='*/':comment=False;i+=2;continue
        elif quote:
            if escape:escape=False
            elif ch=='\\':escape=True
            elif ch==quote:quote=None
        elif source[i:i+2]=='/*':comment=True;i+=2;continue
        elif ch in ('"',"'"):quote=ch
        elif ch=='{':depth+=1
        elif ch=='}':
            depth-=1
            if depth==0:
                # Keep comments/whitespace intact; compare complete blocks only.
                segment=source[start:i+1];rule_start=segment.rfind('*/')+2 if '*/' in segment[:segment.find('{')] else 0
                while rule_start<len(segment) and segment[rule_start].isspace():rule_start+=1
                rules.append((start+rule_start,i+1,segment[rule_start:]));start=i+1
        i+=1
    seen=set();remove=[]
    for a,b,text in reversed(rules):
        if text in seen:remove.append((a,b))
        else:seen.add(text)
    for a,b in sorted(remove,reverse=True):source=source[:a]+source[b:]
    return source,len(remove)

if __name__=='__main__':
    p=ROOT/'ui/styles.css';result,count=consolidate(p.read_text());p.write_text(result);print(f'Regras CSS idênticas consolidadas: {count}.')
