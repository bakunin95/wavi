"use client";
export default function BlogPost({ params }) {
  return <article><h1>{params.slug}</h1></article>;
}
