import { norm } from '../format.js';
/* DATA/TAXONOMY */


/* ================================================================
   6 · TAXONOMY
   ================================================================ */
const RULES = [
  { cat:'Sueldo',          dir: 1, kw:['sueldo','salario','remuneracion','haberes','monotributo','liquidacion','bhu','sancor','sindicato','utec'] },
  { cat:'Otros ingresos',  dir: 1, kw:['reembolso','devolucion','interes','rendimiento','dividendo','venta','cobro','premio','reintegro','honorarios','freelance'] },
  { cat:'Alquiler',        dir:-1, kw:['alquiler','lease','inmobiliaria','propietario'] },
  { cat:'Expensas',        dir:-1, kw:['expensa','comunidad de propietarios','administracion de consortium','condominio','consorcio'] },
  { cat:'Servicios',       dir:-1, kw:['luz','agua','gas','sepe','internet','fibra','telefono','celular','cable','bunker','taxi','uber','didi','entel','personal','ute','antel','movistar','claro','tvcable','oimea'] },
  { cat:'Supermercado',    dir:-1, kw:['supermercado','carrefour','disco','coto','changin','jumbo','alimentos','maxiconsumo','super','walmart','dia','iga','devoto','inglesa','taubre','pereira','carrasco','taqueria'] },
  { cat:'Restaurantes',    dir:-1, kw:['restaurante','bar ','cafe','pizzeria','burger','sushi','delivery','pedidosya','rappi','mcdonald','panaderia','comedor','cocina','wok'] },
  { cat:'Transporte',      dir:-1, kw:['nafta','combustible','ypf','shell','axion','sube','bondi','colectivo','estacionamiento','garage','peaje','remis','multa','abono','ancap','petrobras','gasoil','rent a car'] },
  { cat:'Salud',           dir:-1, kw:['prepaga','osde','medicare','farmacia','gimnasio','dentista','odontolog','laboratorio','analisis','consulta','medicacion','club','fonasa','sanatorio','emege','mutual','clinica','dental','pharmacy'] },
  { cat:'Suscripciones',   dir:-1, kw:['spotify','netflix','icloud','apple','notion','dropbox','adobe','prime video','disney','hbo','canva','figma','chatgpt','openai','github','zoom','microsoft','aws'] },
  { cat:'Hogar',           dir:-1, kw:['ropa','zarpa','indument','calzado','tecnolog','electrodom','hogar','mueble','decoracion','bazar','ferreteria','plomeria','amazon','aliexpress','etsy','ebay'] },
  { cat:'Educación',       dir:-1, kw:['curso','academia','instituto','universidad','facultad','udemy','colegio','guarderia','libro','libreria','udelar','ucu','utad','cevag'] },
  { cat:'Ocio',            dir:-1, kw:['cine','teatro','museo','concierto','viaje','hotel','airbnb','vuelo','aerolinea','airlines','air lines','pasaje','entretenimiento','park','juego'] },
  { cat:'Impuestos',       dir:-1, kw:['agip','afip','iva','ganancias','impuesto','patrimonio','inmuebles','rentas','dgi','impo','tributos'] },
  { cat:'Caja',            dir:-1, kw:['cajero','retiro efectivo','atm','cambio','dolarizacion'] },
  { cat:'Transferencias',  dir:-1, kw:['transferencia','traspaso','envio','debito automatico','billpay','pago tarjeta'] },
  { cat:'Otros',           dir:-1, kw:[] }
];
const CATS = RULES.map(r => r.cat);
function classify(desc, amt){
  const n = norm(desc), dir = amt > 0 ? 1 : -1;
  for(const r of RULES){
    if(r.dir !== dir) continue;
    for(const k of r.kw) if(n.includes(norm(k))) return r.cat;
  }
  return dir > 0 ? 'Otros ingresos' : 'Otros';
}
export { CATS, RULES, classify };
