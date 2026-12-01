import { buttonHref } from "@/lib/max/channel-post";
export function platformCaption(post:{text:string;buttonText?:string|null;buttonUrl?:string|null;shortCode?:string|null;campaign?:string|null},platform:"vk"|"instagram"){
  if(!post.buttonUrl)return post.text;
  return `${post.text}\n\n${post.buttonText||"Подробнее"}: ${buttonHref(post,platform)}${platform==="instagram"?"\nСсылка в подписи неактивна: скопируйте её в браузер.":""}`;
}
