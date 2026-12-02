#!/bin/sh
# Change la version des modules pour contourner le cache de GitHub Pages
v=$(date +%s)
sed -i -E "s#(from '\./[a-z]+\.js)(\?v=[0-9]+)?'#\1?v=$v'#" js/*.js
sed -i -E "s#js/app\.js(\?v=[0-9]+)?\"#js/app.js?v=$v\"#" index.html
