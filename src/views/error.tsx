import { Layout } from './layout';

export function ErrorPage({ message }: { message: string }) {
  return (
    <Layout title={`${message} - 제주 행사 모아보기`}>
      <p class="empty">{message}</p>
      <p style="text-align:center"><a class="btn" href="/">처음으로</a></p>
    </Layout>
  );
}
