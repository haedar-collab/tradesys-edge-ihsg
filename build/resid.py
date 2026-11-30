import re,sys,collections
s=open(sys.argv[1]).read()
# drop the i18n dictionary line for this check
s="\n".join(l for l in s.split("\n") if not l.startswith("const I18N_ID="))
pat=sys.argv[2]
c=collections.Counter(m.group(0) for m in re.finditer(r'.{0,50}(?:'+pat+r').{0,40}',s))
for k,v in c.most_common(int(sys.argv[3]) if len(sys.argv)>3 else 80): print(v,k)
