# Génère worker/relais.js : le relais avec la consigne de l'agent (agent/system-prompt.md) incluse.
# Usage : python3 agent/sync.py   puis copier worker/relais.js dans le Worker Cloudflare.
import json, pathlib
racine = pathlib.Path(__file__).resolve().parent.parent
src = (racine / 'worker' / 'relais.src.js').read_text()
prompt = (racine / 'agent' / 'system-prompt.md').read_text()
verif = (racine / 'agent' / 'verificateur-prompt.md').read_text()
(racine / 'worker' / 'relais.js').write_text(src.replace('__SYSTEM_PROMPT__', json.dumps(prompt, ensure_ascii=False)).replace('__VERIF_PROMPT__', json.dumps(verif, ensure_ascii=False)))
print('worker/relais.js généré')
