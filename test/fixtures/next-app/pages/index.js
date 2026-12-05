export async function getServerSideProps() {
  const res = await fetch("/api/users");
  const users = await res.json();
  return { props: { users } };
}

export default function Home({ users }) {
  return <main><h1>Users</h1><ul>{users.map((u) => <li key={u.id}>{u.id}</li>)}</ul></main>;
}
