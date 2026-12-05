export async function getStaticProps({ params }) {
  return { props: { slug: params.slug } };
}

export async function getStaticPaths() {
  return { paths: [], fallback: true };
}

export default function BlogPost({ slug }) {
  return <article><h1>{slug}</h1></article>;
}
