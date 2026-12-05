export async function GET() {
  return Response.json([]);
}

export const POST = async (request) => {
  const body = await request.json();
  return Response.json(body, { status: 201 });
};
