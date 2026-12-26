import { speakerRequest } from '../backend/server.js';

// Fetch API gives us the exact bytes signed by the platform.
export default {
  async fetch(request) {
    const headers={'Cache-Control':'no-store'};
    try {
      const result=await speakerRequest(request.method,new URL(request.url),Object.fromEntries(request.headers),request.body);
      return Response.json(result,{headers});
    } catch(error) {
      return Response.json({error:'音箱请求未完成'},{headers,status:error.status||503});
    }
  }
};
