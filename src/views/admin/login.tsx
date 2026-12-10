import { Layout } from '../layout';

export function LoginPage({ error }: { error?: string }) {
  return (
    <Layout title="관리자 로그인 - 제주 행사 모아보기">
      <h1>관리자 로그인</h1>
      {error ? <p role="alert" style="color:#c00">{error}</p> : null}
      <form method="post" action="/admin/login">
        <p><input type="password" name="password" placeholder="비밀번호" required autofocus /></p>
        <button class="btn" type="submit">로그인</button>
      </form>
    </Layout>
  );
}
