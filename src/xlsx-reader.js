import { execFileSync } from 'node:child_process';

const PROGRAM = String.raw`import json, sys, zipfile, xml.etree.ElementTree as ET
p, wanted = sys.argv[1:]
ns={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main','r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
def clean(x): return ' '.join((x or '').split())
with zipfile.ZipFile(p) as z:
 ss=[]
 try:
  root=ET.fromstring(z.read('xl/sharedStrings.xml'))
  for si in root.findall('m:si',ns): ss.append(''.join(t.text or '' for t in si.findall('.//m:t',ns)))
 except KeyError: pass
 wb=ET.fromstring(z.read('xl/workbook.xml')); rel=ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
 targets={x.attrib['Id']:x.attrib['Target'] for x in rel}
 sheet=next((s for s in wb.findall('m:sheets/m:sheet',ns) if s.attrib['name']==wanted),None)
 if sheet is None: raise SystemExit('Worksheet not found: '+wanted)
 target=targets[sheet.attrib['{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id']]
 root=ET.fromstring(z.read('xl/'+target.lstrip('/'))); rows=[]
 for r in root.findall('.//m:sheetData/m:row',ns):
  values=[]
  for c in r.findall('m:c',ns):
   v=c.find('m:v',ns); values.append(ss[int(v.text)] if v is not None and c.attrib.get('t')=='s' else (v.text if v is not None else ''))
  rows.append(values)
 headers=[clean(x) for x in rows.pop(0)]
 print(json.dumps({'headers':headers,'rows':[dict(zip(headers,row)) for row in rows]},ensure_ascii=False))`;

export function readXlsxSheet(filename, sheetName) {
  const output = execFileSync('python3', ['-c', PROGRAM, filename, sheetName], { encoding: 'utf8', maxBuffer: 25 * 1024 * 1024 });
  return JSON.parse(output);
}
