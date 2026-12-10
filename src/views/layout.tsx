import type { Child } from 'hono/jsx';

const CSS = `
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,'Apple SD Gothic Neo','Noto Sans KR',sans-serif;background:#f6f7f9;color:#222;line-height:1.5}
main,header>div{max-width:640px;margin:0 auto;padding:12px 16px}
header{background:#fff;border-bottom:1px solid #e3e5e8}
header>div{display:flex;justify-content:space-between;align-items:center}
header a.brand{font-weight:700;font-size:1.1rem;color:#0a6;text-decoration:none}
a{color:#0a6}
.btn{display:inline-block;padding:6px 12px;border:1px solid #0a6;border-radius:999px;background:#fff;color:#0a6;text-decoration:none;font-size:.9rem;cursor:pointer}
.btn.on{background:#0a6;color:#fff}
.presets{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}
form.filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
select,input[type=date]{padding:6px;border:1px solid #ccc;border-radius:6px;font:inherit;max-width:100%}
.card{display:flex;gap:12px;background:#fff;border-radius:10px;padding:10px;margin-bottom:10px;text-decoration:none;color:inherit;border:1px solid #e3e5e8}
.card img,.card .ph{width:84px;height:84px;object-fit:cover;border-radius:8px;background:#e8eaed;flex:none}
.card h2{font-size:1rem;margin:0 0 2px}.meta{font-size:.85rem;color:#555}
.badge{display:inline-block;background:#0a6;color:#fff;border-radius:4px;padding:0 6px;font-size:.75rem;margin-left:4px}
.empty{text-align:center;color:#777;padding:40px 0}
dl.detail dt{font-weight:700;margin-top:10px}dl.detail dd{margin:0;white-space:pre-wrap}
.detail-img{width:100%;border-radius:10px}
`;

export function Layout({ title, children }: { title: string; children?: Child }) {
  return (
    <html lang="ko">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <style>{CSS}</style>
      </head>
      <body>
        <header>
          <div>
            <a class="brand" href="/">제주 행사 모아보기</a>
            <a class="btn" href="/submit">제보하기</a>
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
