const HTML_ESCAPES={ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };
const JSON_ESCAPES={ '<':'\\u003c', '>':'\\u003e', '&':'\\u0026', '\u2028':'\\u2028', '\u2029':'\\u2029' };

function escapeHtml(value){
  return String(value==null?'':value).replace(/[&<>"']/g,char=>HTML_ESCAPES[char]);
}

function safeJsonString(value){
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g,char=>JSON_ESCAPES[char]);
}

export { escapeHtml, safeJsonString };
