#!/usr/bin/env python3
"""Genera i cataloghi della cartella ../../sky (Mappa Stellare), caricati solo quando servono:

  dso.js       oggetti NGC, IC e aggiunte da OpenNGC (CC BY-SA 4.0, Mattia Verga)
  cultures.js  figure, nomi e disegni di altre culture del cielo da stellarium-skycultures (CC BY-SA; disegni: Free Art License, Johan Meuris)
  minor.js     elementi orbitali di asteroidi, pianeti nani e comete (dati MPC e JPL Horizons, raccolti da Stellarium)
               e moti propri delle stelle veloci (HYG v4.1, CC BY-SA 4.0)
  art/*.webp   disegni delle costellazioni

Uso: build-sky.py <OpenNGC> <stellarium-skycultures> <stellarium> <hygdata_v41.csv>
"""
import csv, json, math, os, re, shutil, sys

ngc, cultures, stel, hyg = sys.argv[1:5]
OUT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'sky'))
os.makedirs(os.path.join(OUT, 'art'), exist_ok=True)

def write(name, var, data, note):
    p = os.path.join(OUT, name)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(f'/* Generato da android-app/scripts/build-sky.py. {note} */\nwindow.{var} = ')
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')
    print(name, os.path.getsize(p) // 1024, 'KB')

# ------------------------------------------------------------------ NGC / IC
TYPES = {'G': 's', 'GPair': 'gg', 'GTrpl': 'gg', 'GGroup': 'gg', 'GCl': 'gc', 'OCl': 'oc', 'Cl+N': 'cn', '*Ass': 'oc', 'PN': 'pn', 'HII': 'sfr',
         'EmN': 'sfr', 'Neb': 'neb', 'RfN': 'rn', 'SNR': 'snr', 'DrkN': 'dn', '*': 'st', '**': 'ds', 'Nova': 'st', 'Other': 'x'}
IT = {'NGC0869': "Ammasso Doppio (h Persei)", 'NGC0884': "Ammasso Doppio (χ Persei)", 'NGC7000': 'Nebulosa Nord America', 'NGC0104': '47 Tucanae',
      'NGC1499': 'Nebulosa California', 'NGC5139': 'Omega Centauri', 'NGC3372': 'Nebulosa della Carena', 'NGC2237': 'Nebulosa Rosetta', 'NGC2238': 'Nebulosa Rosetta',
      'NGC0457': 'Ammasso Civetta', 'NGC6960': 'Nebulosa Velo (ovest)', 'NGC6992': 'Nebulosa Velo (est)', 'NGC6995': 'Nebulosa Velo (est)', 'IC5146': 'Nebulosa Bozzolo',
      'NGC2360': 'Ammasso di Caroline', 'NGC7023': 'Nebulosa Iris', 'NGC5128': 'Centaurus A', 'NGC2070': 'Nebulosa Tarantola', 'NGC7293': 'Nebulosa Elica', 'NGC6888': 'Nebulosa Crescente',
      'NGC3242': 'Fantasma di Giove', 'IC5070': 'Nebulosa Pellicano', 'NGC7009': 'Nebulosa Saturno', 'NGC7662': 'Palla di neve blu', 'NGC6543': 'Nebulosa Occhio di Gatto',
      'NGC6946': "Galassia Fuochi d'Artificio", 'NGC3115': 'Galassia Fuso', 'NGC4631': 'Galassia Balena', 'NGC6826': 'Planetaria lampeggiante', 'NGC6302': 'Nebulosa Farfalla',
      'NGC2392': 'Nebulosa Eschimese', 'IC0405': 'Nebulosa Stella Fiammeggiante', 'NGC6822': 'Galassia di Barnard', 'NGC4038': 'Galassie Antenne', 'NGC4039': 'Galassie Antenne',
      'NGC4565': 'Galassia Ago', 'IC0434': 'Nebulosa Testa di Cavallo (sfondo)', 'NGC7635': 'Nebulosa Bolla', 'NGC0253': 'Galassia dello Scultore', 'NGC2261': 'Nebulosa variabile di Hubble',
      'IC0443': 'Nebulosa Medusa', 'NGC2264': 'Ammasso Albero di Natale', 'NGC1435': 'Nebulosa di Merope', 'IC2118': 'Nebulosa Testa di Strega', 'NGC1977': 'Nebulosa Uomo che corre',
      'NGC2174': 'Nebulosa Testa di Scimmia', 'NGC2024': 'Nebulosa Fiamma', 'NGC4755': 'Scrigno di Gioielli', 'NGC6357': 'Nebulosa Guerra e Pace', 'NGC0292': 'Piccola Nube di Magellano',
      'ESO056-115': 'Grande Nube di Magellano', 'IC2602': 'Pleiadi del Sud', 'NGC3132': 'Nebulosa Anello del Sud', 'NGC4676': 'Galassie Topo', 'NGC4889': 'Ammasso della Chioma',
      'NGC1275': 'Perseus A', 'NGC1316': 'Fornax A', 'NGC6188': 'Draghi di Ara', 'NGC1909': 'Nebulosa Testa di Strega', 'NGC2244': 'Ammasso della Rosetta', 'NGC0281': 'Nebulosa Pacman',
      'IC1805': 'Nebulosa Cuore', 'IC1848': 'Nebulosa Anima', 'IC4604': 'Nebulosa di Rho Ophiuchi', 'NGC0891': 'Galassia NGC 891, di taglio', 'NGC7789': 'Rosa di Caroline', 'NGC0752': 'Ammasso NGC 752',
      'B033': 'Nebulosa Testa di Cavallo', 'C009': 'Nebulosa Caverna', 'C041': 'Iadi', 'C099': 'Sacco di Carbone', 'Mel111': 'Ammasso della Chioma di Berenice', 'Cl399': "Attaccapanni (Collinder 399)",
      'HCG092': 'Quintetto di Stephan', 'HCG079': 'Sestetto di Seyfert', 'C014': 'Ammasso Doppio'}
# magnitudini corrette dove il catalogo riporta valori palesemente errati (V 11,1 per NGC 253)
FIX_MAG = {'NGC0253': 7.6, 'IC0434': None, 'NGC1990': None, 'IC1318': None}

def sexa(s, k=1):
    m = re.match(r'([+-]?)(\d+):(\d+):([\d.]+)', s)
    return (-1 if m[1] == '-' else 1) * (int(m[2]) + int(m[3]) / 60 + float(m[4]) / 3600) * k

def nice(name):
    m = re.match(r'^(NGC|IC)0*(\d+)(.*)$', name)
    return f'{m[1]} {m[2]}{m[3]}'.strip() if m else re.sub(r'^(B|C|Mel|Cl|HCG)0*(\d+)$', lambda m: {'B': 'Barnard', 'C': 'Caldwell', 'Mel': 'Melotte', 'Cl': 'Collinder', 'HCG': 'Hickson'}[m[1]] + ' ' + m[2], name)

rows, alias = [], {}
for fn in ('NGC.csv', 'addendum.csv'):
    for r in csv.DictReader(open(os.path.join(ngc, 'database_files', fn), encoding='utf-8'), delimiter=';'):
        t, name = r['Type'], r['Name']
        if t == 'Dup':
            to = f"NGC{r['NGC']}" if r['NGC'] else (f"IC{r['IC']}" if r['IC'] else '')
            if to and ',' not in to: alias[nice(name)] = nice(to)
            continue
        if t == 'NonEx' or not r['RA'] or r['M']: continue            # i Messier hanno già il loro catalogo
        num = lambda k: float(r[k]) if r[k] else None
        v, b = num('V-Mag'), num('B-Mag')
        # la magnitudine B è più debole della V: correzione media di 0,7
        mag = FIX_MAG.get(name, v if v is not None and not (b is not None and v > b + 1.5) else (round(b - 0.7, 1) if b is not None else None))
        code = TYPES[t]
        if t == 'G' and r['Hubble'][:1] == 'E': code = 'e'
        if t == 'G' and r['Hubble'][:1] == 'I': code = 'i'
        common = IT.get(name, '')
        en = r['Common names'].split(',')[0].strip()
        rows.append([nice(name), code, round(sexa(r['RA'], 15), 3), round(sexa(r['Dec']), 3), None if mag is None else round(mag, 1),
                     num('MajAx') or 0, num('MinAx') or 0, int(float(r['PosAng'])) if r['PosAng'] else -1, common or en] + ([en] if common and en else []))
        ids = re.search(r'\bC (\d{3})\b', r['Identifiers'] or '')
        if ids: alias[f'Caldwell {int(ids[1])}'] = nice(name)
rows.sort(key=lambda x: (x[4] is None, x[4] or 0))
print('oggetti', len(rows), 'alias', len(alias))
write('dso.js', 'SkyDSO', {'rows': rows, 'alias': alias}, 'OpenNGC, CC BY-SA 4.0, Mattia Verga: https://github.com/mattiaverga/OpenNGC')

# ------------------------------------------------------------------ culture del cielo
hips = {}
minhip = {}
pm = []
SKY = os.path.join(OUT, '..', 'skydata.js')
for r in csv.DictReader(open(hyg, encoding='utf-8')):
    if r['hip']: hips[int(r['hip'])] = (float(r['ra']) * 15, float(r['dec']), float(r['mag']))
    if r['id'] != '0' and r['hip'] and float(r['mag']) <= 8 and math.hypot(float(r['pmra']), float(r['pmdec'])) > 150:
        pm += [int(r['hip']), round(float(r['pmra'])), round(float(r['pmdec']))]     # mas/anno (AR già per cos dec)

CULT = [('western', 'Occidentale (Stellarium)'), ('western_rey', 'Occidentale (H. A. Rey)'), ('chinese', 'Cinese'), ('indian', 'Indiana (Nakshatra)'), ('norse', 'Norrena'), ('romanian', 'Romena'),
        ('sami', 'Sami (Lapponia)'), ('boorong', 'Boorong (Australia)'), ('maori', 'Maori'), ('hawaiian_starlines', 'Hawaiana'), ('tongan', 'Tongana'), ('blackfoot', 'Piedi Neri (Nord America)')]
def po(c):
    out, key, val, mode = {}, '', '', None
    unq = lambda s: json.loads(s)
    p = os.path.join(cultures, c, 'po', 'it.po')
    if not os.path.exists(p): return out
    for line in open(p, encoding='utf-8'):
        line = line.strip()
        if line.startswith('msgid '): key, val, mode = unq(line[6:]), '', 'k'
        elif line.startswith('msgstr '): val, mode = unq(line[7:]), 'v'
        elif line.startswith('"'):
            if mode == 'k': key += unq(line)
            elif mode == 'v': val += unq(line)
        elif not line and key: out[key] = val or key; key = ''
    if key: out[key] = val or key
    return out
data, extra, art = [], {}, {}
for c, name in CULT:
    j = json.load(open(os.path.join(cultures, c, 'index.json'), encoding='utf-8'))
    tr = po(c)
    cons = []
    for k in j['constellations']:
        lines = [[h for h in l if isinstance(h, int)] for l in k.get('lines', [])]
        lines = [l for l in lines if len(l) > 1]
        for l in lines:
            for h in l:
                if h in hips and hips[h][2] > 7.9: extra[h] = [round(hips[h][0], 3), round(hips[h][1], 3)]
                if h not in hips: print('HIP mancante', c, h)
        lines = [[h for h in l if h in hips] for l in lines]
        nm = k.get('common_name', {})
        en = nm.get('english', '')
        nat = nm.get('native') or nm.get('pronounce') or ''
        if c == 'western': cons.append([k['iau'], '', lines])
        elif lines: cons.append([tr.get(en, en) or nat, nat if nat != en else '', lines])
        if c == 'western' and k.get('image'):
            im = k['image']; f = os.path.basename(im['file'])
            art[k['iau']] = [f, im['size'], [[a['pos'][0], a['pos'][1], round(hips[a['hip']][0], 3), round(hips[a['hip']][1], 3)] for a in im['anchors']]]
            shutil.copy(os.path.join(cultures, c, im['file']), os.path.join(OUT, 'art', f))
    data.append({'id': c, 'name': name, 'cons': cons})
    if c == 'western':
        ast = []
        names = {'Big Dipper': 'Grande Carro', 'Little Dipper': 'Piccolo Carro', 'Summer Triangle': 'Triangolo Estivo', 'Winter Triangle': 'Triangolo Invernale', 'Spring Triangle': 'Triangolo di Primavera',
                 'Great Square of Pegasus': 'Grande Quadrato di Pegaso', 'Teapot': 'Teiera', 'Northern Cross': 'Croce del Nord', 'Orion\'s Belt': 'Cintura di Orione', 'Belt of Orion': 'Cintura di Orione', 'Winter Hexagon': 'Esagono Invernale',
                 'Sickle': 'Falce', 'Keystone': 'Chiave di volta', 'Kite': 'Aquilone', 'Water Jar': "L'anfora", 'Circlet': 'Anello dei Pesci', 'False Cross': 'Falsa Croce', 'Head of Hydra': "Testa dell'Idra", 'Lozenge': 'Losanga',
                 'Great Diamond': 'Grande Diamante', 'Winter Hexagon (Winter Circle)': 'Esagono Invernale', 'Heavenly G': 'G celeste', 'Segment of Perseus': 'Segmento di Perseo', 'W': 'W di Cassiopea', 'Butterfly': 'Farfalla di Ercole',
                 'Sail': 'Vela del Corvo', 'Coathanger': 'Attaccapanni', "Job's Coffin": 'Bara di Giobbe', 'V of Taurus': 'V del Toro', 'Triangulum Minus': 'Triangolo Minore', "Ptolemy's Triangle": 'Triangolo di Tolomeo',
                 'Bier': 'Feretro', 'Guardians of the Pole (Guards)': 'Guardiani del Polo', 'Mini-Cassiopeia': 'Mini Cassiopea', 'Big Dipper (Plough)': 'Grande Carro', 'Seven Stars Row': 'Fila delle sette stelle', 'Pointers': 'Puntatori',
                 'Dragon Head (Lozenge)': 'Testa del Drago', 'Head of Medusa Gorgon': 'Testa di Medusa', 'Goatlings (Kids)': 'Capretti', 'Y in Aquarius (The Urn or Water Jar)': "Anfora dell'Acquario", "Orion's Sword": 'Spada di Orione',
                 "Orion's Shield": 'Scudo di Orione', "Orion's Cudgel": 'Clava di Orione', 'Head of Whale': 'Testa della Balena', 'Head of Serpent': 'Testa del Serpente', 'Milk Dipper': 'Mestolo del Latte', 'Egyptian Cross': 'Croce Egizia',
                 'Diamond Cross': 'Croce di Diamante', 'Arc of the King': 'Arco del Re', 'Head of Centaurus': 'Testa del Centauro', "Venus' Mirror": 'Specchio di Venere', 'Butterfly of Orion': 'Farfalla di Orione', 'Fish Hook': 'Amo da pesca',
                 'Bull of Poniatowski': 'Toro di Poniatowski', 'Trapezoid': 'Trapezio', 'Three Patriarchs': 'Tre Patriarchi', 'Northern Fly': 'Mosca Boreale', "Davis' Dog": 'Cane di Davis', "Honores Friderici (Frederick's Glory)": 'Gloria di Federico',
                 'Christmas Goose': 'Oca di Natale', 'Arrow': 'Freccia', 'Flying Minnow': 'Pesciolino volante', 'Mini-Dipper': 'Mini Carro', 'Red-Necked Emu': 'Emù dal collo rosso'}
        for a in j['asterisms']:
            if a.get('is_ray_helper'): continue
            en = a.get('common_name', {}).get('english', '')
            ls = [[h for h in l if isinstance(h, int) and h in hips] for l in a.get('lines', [])]
            ls = [l for l in ls if len(l) > 1]
            key = re.sub(r'^The ', '', en)
            if ls: ast.append([names.get(key, tr.get(en, en)), ls])
            for l in ls:
                for h in l:
                    if hips[h][2] > 7.9: extra[h] = [round(hips[h][0], 3), round(hips[h][1], 3)]
        asterisms = ast
        print('asterismi:', [a[0] for a in ast])
write('cultures.js', 'SkyCultures', {'list': data, 'asterisms': asterisms, 'extra': extra, 'art': art},
      'stellarium-skycultures, CC BY-SA (disegni di Johan Meuris, Free Art License): https://github.com/Stellarium/stellarium-skycultures')

# ------------------------------------------------------------------ corpi minori
def ini(path):
    out, cur = [], None
    for line in open(path, encoding='utf-8'):
        line = line.strip()
        if line.startswith('['): cur = {}; out.append(cur)
        elif '=' in line and cur is not None and not line.startswith('#'):
            k, v = line.split('=', 1); cur[k.strip()] = v.strip()
    return out
bodies = ini(os.path.join(stel, 'data', 'ssystem_minor.ini'))
F = lambda b, k, d=None: float(b[k]) if k in b else d
IT_MINOR = {'Ceres': 'Cerere', 'Pallas': 'Pallade', 'Juno': 'Giunone', 'Vesta': 'Vesta', 'Hebe': 'Ebe', 'Pluto': 'Plutone', 'Iris': 'Iride', 'Hygiea': 'Igea', 'Astraea': 'Astrea', 'Psyche': 'Psiche', 'Eros': 'Eros'}
ast, seen = [], set()
hor = json.load(open(os.path.join(stel, 'data', 'asteroid_elements.json')))
multi = {}
for a in hor['asteroids']:
    es = [e for e in a['elements'] if 2415000 < e['epoch_jde'] < 2487500]
    # un insieme di elementi ogni circa 2 anni: tra uno e l'altro si usa il più vicino
    multi[a['number']] = [[e['epoch_jde'], round(e['semi_major_axis'], 7), round(e['eccentricity'], 7), round(e['inclination'], 5), round(e['ascending_node'], 5), round(e['arg_of_pericenter'], 5), round(e['mean_anomaly'], 5)] for e in es[::2]]
for b in bodies:
    if b.get('type') not in ('asteroid', 'dwarf planet', 'plutino', 'cubewano', 'scattered disc object', 'sednoid'): continue
    H = F(b, 'absolute_magnitude', 99); a = F(b, 'orbit_SemiMajorAxis') or 0
    if not a or 'orbit_MeanAnomaly' not in b: continue
    q = a * (1 - F(b, 'orbit_Eccentricity', 0))
    best = H + 5 * math.log10(q * max(0.05, q - 1)) if q > 1.05 else 0
    n = int(b.get('minor_planet_number', 0) or 0)
    name = b.get('name') or b.get('iau_designation')
    if not name: continue
    if best > 11.2 and b['type'] == 'asteroid': continue             # solo quelli alla portata di un piccolo strumento
    if n in seen: continue
    seen.add(n)
    el = multi.get(n) or [[F(b, 'orbit_Epoch'), round(a, 7), F(b, 'orbit_Eccentricity'), F(b, 'orbit_Inclination'), F(b, 'orbit_AscendingNode'), F(b, 'orbit_ArgOfPericenter'), F(b, 'orbit_MeanAnomaly')]]
    ast.append([n, IT_MINOR.get(name, name), H, F(b, 'slope_parameter', 0.15), el])
com = []
for b in bodies:
    if b.get('type') not in ('comet', 'interstellar object') or 'orbit_PericenterDistance' not in b: continue
    d = b.get('iau_designation', '')
    nm = re.sub(r' \((20\d\d|1986)\)$', '', b['name'])
    if d and not re.match(r'\d+[PDI](-\w+)?(/|$)|[CPA]/\d', nm): nm = f'{d} ({nm})'
    com.append([nm, F(b, 'orbit_TimeAtPericenter'), F(b, 'orbit_PericenterDistance'), F(b, 'orbit_Eccentricity'), F(b, 'orbit_ArgOfPericenter'), F(b, 'orbit_AscendingNode'), F(b, 'orbit_Inclination'),
                F(b, 'absolute_magnitude', 10), F(b, 'slope_parameter', 4)])
print('asteroidi', len(ast), 'comete', len(com), 'moti propri', len(pm) // 3)
write('minor.js', 'SkyMinor', {'date': '2026-12-31', 'asteroids': ast, 'comets': com, 'pm': pm}, 'Elementi orbitali: Minor Planet Center e JPL Horizons, raccolti da Stellarium; moti propri: HYG v4.1 (CC BY-SA 4.0)')
