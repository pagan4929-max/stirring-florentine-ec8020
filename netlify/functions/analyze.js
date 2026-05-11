exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  try {
    const { ticker, assetType, exchange, lang } = JSON.parse(event.body);
    const apiKey = process.env.ANTHROPIC_API_KEY;

    if (!apiKey) {
      return {
        statusCode: 500, headers,
        body: JSON.stringify({ error: 'API key no configurada en Netlify. Ve a Site Settings → Environment Variables y agrega ANTHROPIC_API_KEY.' })
      };
    }

    const langInstr = lang === 'es'
      ? 'Responde en español. IMPORTANTE: cada valor de string debe ser UNA SOLA LINEA, sin saltos de linea, sin caracteres de control.'
      : 'Respond in English. IMPORTANT: each string value must be ONE SINGLE LINE, no newlines, no control characters.';

    const sysprompt = `Eres un analista financiero experto. ${langInstr}

Retorna UNICAMENTE este JSON (sin texto extra, sin backticks, sin markdown):
{"ticker":"","nombre":"","tipo":"","resumen_ejecutivo":"","tecnico":{"tendencia":"ALCISTA|BAJISTA|LATERAL","fuerza_tendencia":"FUERTE|MODERADA|DEBIL","soportes":["",""],"resistencias":["",""],"indicadores":{"rsi":"","macd":"","medias_moviles":"","volumen":""},"patrones":"","analisis_detallado":""},"fundamental":{"valoracion":"SOBREVALORADO|INFRAVALORADO|JUSTO VALOR","metricas_clave":"","catalistas":"","analisis_detallado":""},"sentimiento":{"mercado":"POSITIVO|NEGATIVO|NEUTRAL","institucional":"","minorista":"","noticias":"","fear_greed":"","analisis_detallado":""},"riesgo":{"nivel":"ALTO|MEDIO|BAJO","volatilidad":"","beta":"","escenario_alcista":"","escenario_bajista":"","stop_loss_sugerido":"","analisis_detallado":""},"senales":{"primaria":"COMPRA|VENTA|MANTENER","confianza":"ALTA|MEDIA|BAJA","zona_entrada":"","objetivo_precio":"","timeframe":"","razon":"","senales_especificas":[{"tipo":"COMPRA|VENTA|MANTENER","descripcion":"","condicion":""}]},"consideraciones_especiales":""}`;

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5',
        max_tokens: 2000,
        system: sysprompt,
        messages: [{ role: 'user', content: `Analiza: ${ticker} (Tipo: ${assetType}, Exchange: ${exchange}). Referencia: Mayo 2026.` }]
      })
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = err?.error?.message || res.statusText;
      return { statusCode: res.status, headers, body: JSON.stringify({ error: msg }) };
    }

    const data = await res.json();
    const txt = data.content?.find(b => b.type === 'text')?.text || '';

    // Step 1: fix smart quotes and strip markdown fences
    let clean = txt
      .replace(/[\u201C\u201D\u00AB\u00BB]/g, '"')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/g, '')
      .trim();

    // Step 2: extract JSON object
    const start = clean.indexOf('{');
    const end = clean.lastIndexOf('}');
    if (start === -1 || end === -1) {
      throw new Error('No se encontro JSON en la respuesta.');
    }
    let jsonStr = clean.slice(start, end + 1);

    // Step 3: sanitize — remove control characters inside string values
    // Replace literal newlines/tabs/carriage returns inside JSON strings
    jsonStr = jsonStr.replace(
      /"((?:[^"\\]|\\.)*)"/g,
      (match, inner) => {
        const sanitized = inner
          .replace(/\n/g, ' ')
          .replace(/\r/g, '')
          .replace(/\t/g, ' ')
          .replace(/[\x00-\x1F\x7F]/g, ' ');
        return '"' + sanitized + '"';
      }
    );

    // Step 4: parse
    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch (e1) {
      // Step 5: last resort — use a forgiving approach
      // Remove trailing commas before } or ]
      jsonStr = jsonStr
        .replace(/,\s*}/g, '}')
        .replace(/,\s*]/g, ']');
      try {
        parsed = JSON.parse(jsonStr);
      } catch (e2) {
        throw new Error('JSON parse error: ' + e2.message);
      }
    }

    return { statusCode: 200, headers, body: JSON.stringify({ result: parsed }) };

  } catch (e) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: e.message }) };
  }
};
