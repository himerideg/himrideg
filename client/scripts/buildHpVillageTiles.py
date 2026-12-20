import collections,gzip,json,math,pathlib,sys,zipfile
from pyproj import Transformer

# Survey of India / NWIC Himachal Pradesh village-boundary GeoJSON.
# https://nwdp.nwic.gov.in/dataset/village-boundary/resource/5e83ba19-b3bc-4dbc-be5f-33b0d229b1b3
source,out=map(pathlib.Path,sys.argv[1:3])
out.mkdir(parents=True,exist_ok=True)
with zipfile.ZipFile(source) as z:
    with z.open(next(n for n in z.namelist() if n.lower().endswith('.geojson'))) as stream:
        data=json.load(stream)
assert data.get('crs',{}).get('properties',{}).get('name','').endswith('7755')
project=Transformer.from_crs(7755,4326,always_xy=True)
tiles=collections.defaultdict(list)
n=0
for f in data['features']:
    props=f['properties']
    name=str(props.get('village') or '').strip()
    g=f.get('geometry')
    if not name or not any(c.isalpha() for c in name) or not g or g['type']!='MultiPolygon': continue
    polygons=[]
    for polygon in g['coordinates']:
        result=[]
        for ring in polygon:
            coords=[tuple(round(v,5) for v in project.transform(*p[:2])) for p in ring]
            result.append([v for i,p in enumerate(coords) if i==0 or coords[i-1]!=p for v in p])
        if result and len(result[0])>=8:
            polygons.append(result)
    if not polygons:continue
    xx=[v for poly in polygons for ring in poly for v in ring[::2]]
    yy=[v for poly in polygons for ring in poly for v in ring[1::2]]
    box=[min(xx),min(yy),max(xx),max(yy)]
    if not (74<box[0]<=box[2]<81 and 28<box[1]<=box[3]<35):continue
    entry=[name,box,polygons]
    for i in range(math.floor(box[0]*2),math.floor(box[2]*2)+1):
      for j in range(math.floor(box[1]*2),math.floor(box[3]*2)+1):
        tiles[f'{i}-{j}'].append(entry)
    n+=1
for cell,entries in tiles.items():
    d=json.dumps(entries,separators=(',',':'),ensure_ascii=False).encode()
    (out/(cell+'.bin')).write_bytes(gzip.compress(d,compresslevel=9,mtime=0))
print(json.dumps({'count':n,'tiles':sorted(tiles),'totalBytes':sum(p.stat().st_size for p in out.glob('*.bin')),'largest':max(p.stat().st_size for p in out.glob('*.bin'))}))
