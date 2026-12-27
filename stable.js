// Anti-clignotement : réécrire un bloc avec exactement le même contenu ne fait rien.
// Sans ça, les écrans TV et les téléphones, qui se redessinent toutes les 1 à 2 secondes,
// recréent les images et relancent les animations à chaque fois, ce qui fait clignoter l'écran.
(function(){
  const d=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
  Object.defineProperty(Element.prototype,'innerHTML',{
    configurable:true,
    get(){return d.get.call(this);},
    set(h){
      h=String(h);
      // on ne saute la réécriture que si le bloc n'a pas été modifié autrement depuis
      if(this.__aqSrc===h&&this.__aqOut===d.get.call(this))return;
      d.set.call(this,h);
      this.__aqSrc=h;this.__aqOut=d.get.call(this);
    }
  });
  // même chose pour un texte simple réécrit à l'identique
  const t=Object.getOwnPropertyDescriptor(Node.prototype,'textContent');
  Object.defineProperty(Node.prototype,'textContent',{
    configurable:true,
    get(){return t.get.call(this);},
    set(v){
      const c=this.childNodes;
      if(this.nodeType===1&&c.length===1&&c[0].nodeType===3&&c[0].data===String(v??''))return;
      t.set.call(this,v);
    }
  });
})();
