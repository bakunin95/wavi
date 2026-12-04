export default async function Home() {
  const res = await fetch("/api/orders");
  const orders = await res.json();
  return <main><h1>Orders</h1><ul>{orders.map((o) => <li key={o.id}>{o.id}</li>)}</ul></main>;
}
