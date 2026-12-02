(function (TL) {
  const { tokens, parseNumber, shuffle } = TL.u;

  function sentencesOf(ch) {
    const out = [];
    ch.topics.forEach((t) => (t.content || '').split(/(?<=[.!?])\s+|\n+/).forEach((s) => { s = s.trim(); if (s.length > 12) out.push({ s, topic: t }); }));
    return out;
  }
  function retrieve(ch, query, k = 2) {
    const q = new Set(tokens(query));
    return sentencesOf(ch)
      .map((x) => ({ ...x, score: tokens(x.s).filter((w) => q.has(w)).length + (tokens(x.topic.title).some((w) => q.has(w)) ? 1 : 0) }))
      .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
  }

  const GEMINI_DEFAULT = 'gemini-2.5-flash';
  // Gọi fetch, tự thử lại khi bị giới hạn lượt (429) hoặc quá tải (503).
  async function fetchRetry(url, init, tries = 3) {
    for (let a = 0; ; a++) {
      const res = await fetch(url, init);
      if ((res.status === 429 || res.status === 503) && a < tries - 1) { await new Promise((r) => setTimeout(r, 3000 * (a + 1))); continue; }
      return res;
    }
  }
  let lastError = '';

  // Gọi mô hình thật. Trả về chuỗi, hoặc null nếu chưa có key / bị lỗi (khi đó dùng gia sư offline).
  async function callLLM(system, user, opts = {}) {
    const st = TL.store.state.settings;
    const apiKey = (st.apiKey || '').trim();
    if (!apiKey) return null;
    const provider = st.provider || 'gemini';
    lastError = '';
    try {
      if (provider === 'openai') {
        const res = await fetchRetry('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
          body: JSON.stringify({ model: st.model || 'gpt-4o-mini', temperature: 0.4, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const j = await res.json();
        return j.choices?.[0]?.message?.content?.trim() || null;
      }
      // Google Gemini (generateContent)
      let model = (st.model || '').trim();
      if (!model || /^gpt/i.test(model)) model = GEMINI_DEFAULT;
      const res = await fetchRetry('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: Object.assign({ temperature: 0.4 }, opts.json ? { responseMimeType: 'application/json' } : {}),
        }),
      });
      if (!res.ok) {
        let msg = 'HTTP ' + res.status;
        try { msg += ' – ' + ((await res.json()).error?.message || '').slice(0, 160); } catch (e) {}
        throw new Error(msg);
      }
      const j = await res.json();
      const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
      if (!text) throw new Error('Phản hồi rỗng (có thể bị bộ lọc an toàn chặn)');
      return text;
    } catch (e) {
      lastError = e.message || String(e);
      console.warn('LLM lỗi, dùng gia sư offline', e);
      return null;
    }
  }
  const lessonText = (ch, max = 6000) => ch.topics.map((t) => `## ${t.title}\n${t.content}`).join('\n\n').slice(0, max);
  const answerText = (q) => (q.type === 'mcq' ? q.options[q.answer] : String(q.answer));

  async function chat(ch, question) {
    const llm = await callLLM(
      `Bạn là gia sư tiếng Việt cho chương "${ch.title}". Giải thích ngắn gọn, dựa trên bài giảng dưới đây, kết thúc bằng một câu hỏi để người học tự kiểm tra.\n\n${lessonText(ch)}`, question);
    if (llm) return llm;
    const note = lastError ? `(Không gọi được AI trực tuyến: ${lastError}. Đang dùng gia sư offline.)\n\n` : '';
    const hits = retrieve(ch, question);
    if (!hits.length) {
      const topics = ch.topics.map((t) => t.title).join(', ');
      return note + `Mình chưa tìm thấy đoạn nào trong bài giảng khớp với câu hỏi. Chương này gồm: ${topics}. Bạn thử hỏi cụ thể hơn, ví dụ “${ch.topics[0]?.title} là gì?”`;
    }
    const t = hits[0].topic.title;
    return note + `Theo bài giảng (${t}):\n` + hits.map((h) => '• ' + h.s).join('\n') + `\n\nTự kiểm tra: bạn có thể giải thích lại “${t}” bằng lời của mình và cho một ví dụ không?`;
  }

  async function hint(ch, q) {
    const llm = await callLLM('Bạn là gia sư. Đưa MỘT gợi ý ngắn (tối đa 2 câu) giúp người học tự giải. TUYỆT ĐỐI không nêu đáp án, không nêu kết quả số.', `Câu hỏi: ${q.prompt}${q.options ? '\nLựa chọn: ' + q.options.join(' | ') : ''}`);
    if (llm) return llm;
    if (q.hint) return q.hint;
    const hits = retrieve(ch, q.prompt, 1);
    return hits.length ? `Đọc lại ý này trong bài giảng: “${hits[0].s.slice(0, 80)}…”` : 'Gạch chân từ khoá trong đề và nhớ lại định nghĩa tương ứng.';
  }

  async function explain(ch, q) {
    const llm = await callLLM('Bạn là gia sư. Giải thích ngắn gọn vì sao đáp án đúng là đúng, từng bước.', `Câu hỏi: ${q.prompt}\nĐáp án đúng: ${answerText(q)}`);
    if (llm) return llm;
    return `Đáp án đúng: ${answerText(q)}.\n${q.explain || ''}`.trim();
  }

  async function checkReasoning(ch, q, text) {
    const llm = await callLLM('Bạn là gia sư. Nhận xét lập luận của người học: chỉ ra bước đúng, bước còn thiếu hoặc sai. KHÔNG nêu đáp án đúng. Tối đa 4 câu.', `Câu hỏi: ${q.prompt}\nĐáp án đúng (chỉ để bạn đối chiếu, không được tiết lộ): ${answerText(q)}\nLập luận của người học: ${text}`);
    if (llm) return llm;
    const t = tokens(text).join(' ');
    const kws = (q.keywords || []).filter((k) => t.includes(k));
    const n = parseNumber(text);
    const target = q.numAnswer ?? (q.type === 'num' ? q.answer : null);
    const parts = [];
    if (kws.length) parts.push(`Bạn đã nhắc tới ý quan trọng (${kws.join(', ')}) – hướng đi hợp lý.`);
    else parts.push('Lập luận chưa nêu rõ khái niệm then chốt của câu này.');
    if (target != null && n != null) parts.push(Math.abs(n - target) <= (q.tol || 0.011) ? 'Kết quả trung gian của bạn có vẻ nhất quán. Kiểm tra lại đơn vị và cách làm tròn.' : 'Có thể một bước tính chưa đúng – thử làm lại chậm từng bước.');
    if (text.trim().split(/\s+/).length < 8) parts.push('Thử viết đủ các bước: bạn bắt đầu từ đâu, dùng công thức nào, vì sao.');
    parts.push('Gợi ý: ' + (q.hint || 'đối chiếu với định nghĩa trong bài giảng.'));
    return parts.join('\n');
  }


  // Câu hỏi về thông tin hành chính (không phải kiến thức) sẽ bị loại.
  const JUNK_Q = /(địa chỉ e-?mail|số điện thoại|giảng viên|trường đại học|đại học đà nẵng|kết thúc bằng|xuất hiện ở dòng|slide số|trang bìa|tên (?:của )?(?:trường|khoa)|who is the lecturer|phone number)/i;
  const wc = (s) => (String(s).match(/\S+/g) || []).length;

  async function pool(items, limit, fn) {
    let i = 0;
    const run = async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  }

  // Sinh câu hỏi trắc nghiệm từ bài giảng bằng AI (các chương chạy song song, tối đa 3 chương cùng lúc).
  // Trả về số câu tạo được (0 nếu chưa có key / lỗi). Chương nào AI đã trả lời hợp lệ sẽ được gắn _aiTried.
  async function generateQuestions(chapters, perChapter = 8, onProgress) {
    if (!online()) return 0;
    const { uid, norm } = TL.u;
    let made = 0, done = 0;
    await pool(chapters, 3, async (ch) => {
      const words = ch.topics.reduce((n, t) => n + wc(t.content), 0);
      if (words < 30) { ch._aiTried = true; done++; onProgress && onProgress(done, chapters.length); return; }
      const n = Math.max(2, Math.min(perChapter, Math.round(words / 45)));
      const raw = await callLLM(
        'Bạn là giảng viên ra đề kiểm tra kiến thức. Chỉ trả về JSON hợp lệ, không thêm chữ nào khác.',
        `Dựa CHỈ trên bài giảng dưới đây, hãy ra TỐI ĐA ${n} câu trắc nghiệm (mỗi câu đúng 4 lựa chọn, đúng 1 đáp án). Viết bằng cùng ngôn ngữ với bài giảng.\n` +
        'QUY TẮC:\n' +
        '- Chỉ hỏi về KIẾN THỨC cốt lõi: khái niệm, định nghĩa, quy trình/các bước, so sánh/phân biệt, nguyên nhân – kết quả, ví dụ áp dụng, công thức.\n' +
        '- TUYỆT ĐỐI KHÔNG hỏi về thông tin hành chính hoặc hình thức của tài liệu: tên trường, khoa, giảng viên, email, số điện thoại, năm/ngày, số slide/trang, vị trí của câu trong bài, lời cảm ơn, mục lục, tài liệu tham khảo. Bỏ qua hoàn toàn các phần đó.\n' +
        '- Câu hỏi phải tự đứng được, không viết kiểu “theo bài giảng”, “ở slide này”.\n' +
        '- Nếu bài giảng không đủ kiến thức thật để ra đủ câu, hãy ra ÍT câu hơn, thậm chí trả về mảng rỗng []. Không bịa thêm cho đủ số.\n' +
        '- Các lựa chọn sai phải hợp lý, cùng loại với đáp án đúng, không trùng nhau. Vị trí đáp án đúng phải đa dạng.\n' +
        'Trả về mảng JSON, mỗi phần tử có dạng: {"topic": "tên chủ đề", "prompt": "câu hỏi", "options": ["A","B","C","D"], "answer": số thứ tự đáp án đúng bắt đầu từ 0, "explain": "giải thích ngắn", "hint": "gợi ý không lộ đáp án", "keywords": ["từ khoá"], "level": 1|2|3 (1 dễ, 3 khó)}.\n\n' +
        'BÀI GIẢNG:\n' + lessonText(ch, 12000), { json: true });
      done++; onProgress && onProgress(done, chapters.length);
      if (!raw) return;
      let arr;
      try { arr = JSON.parse(raw.replace(/^\s*```(?:json)?|```\s*$/g, '').trim()); } catch (e) { return; }
      if (!Array.isArray(arr)) arr = arr?.questions;
      if (!Array.isArray(arr)) return;
      ch._aiTried = true;
      const seen = new Set(ch.questions.map((q) => norm(q.prompt).trim()));
      let rr = 0;
      arr.forEach((o) => {
        if (!o || !o.prompt || !Array.isArray(o.options) || o.options.length < 2) return;
        const ans = Number(o.answer);
        if (!Number.isInteger(ans) || ans < 0 || ans >= o.options.length) return;
        if (JUNK_Q.test(o.prompt) || JUNK_Q.test(o.explain || '')) return;
        const opts = o.options.map(String);
        if (new Set(opts.map((x) => norm(x).trim())).size !== opts.length) return;
        const key = norm(o.prompt).trim();
        if (seen.has(key)) return; seen.add(key);
        const tp = ch.topics.find((t) => o.topic && t.title.toLowerCase().includes(String(o.topic).toLowerCase())) || ch.topics[rr % ch.topics.length];
        const stage = [1, 2, 2, 3][rr++ % 4];
        ch.questions.push({ id: uid('q'), topicId: tp.id, stage, type: 'mcq', prompt: String(o.prompt), options: opts, answer: ans,
          explain: String(o.explain || ''), hint: String(o.hint || ''), keywords: (o.keywords || []).map((k) => String(k).toLowerCase()),
          source: 'ai', status: 'pending', verified: true });
        made++;
      });
    });
    return made;
  }

  const online = () => !!(TL.store.state.settings.apiKey || '').trim();
  TL.ai = { chat, hint, explain, checkReasoning, retrieve, sentencesOf, online, generateQuestions, lastError: () => lastError, _shuffle: shuffle };
})(window.TL);
