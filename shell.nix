{ pkgs ? import <nixpkgs> {} }:

pkgs.mkShell {
  packages = [ pkgs.python313 ];

  shellHook = ''
    echo "Depuis le dossier du fichier .js, lancer le serveur :"
    echo "bash : python -m http.server 8000"
    echo "Puis ouvrir http://localhost:8000"
  '';
}
