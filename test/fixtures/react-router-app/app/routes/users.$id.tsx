export async function loader({ params }) {
  return { id: params.id };
}

export const action = async ({ request }) => {
  return { ok: true };
};

export default function UserDetail() {
  return <main><h1>User</h1></main>;
}
