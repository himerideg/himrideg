// Private enrollment artifact only. A payable QR is independently generated
// from the verified VPA and locked fare; an uploaded image never authorizes payment.
const multer=require("multer"),Method=require("../models/DriverPayoutMethod");
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:1024*1024,files:1,fields:0}});
const valid=v=>/^[a-f0-9]{24}$/i.test(String(v||""));
const fail=(res,status,code,message)=>res.status(status).json({success:false,code,message});
exports.uploadDriverQr=(req,res,next)=>{
 if(req.user?.role!=="driver")return fail(res,403,"DRIVER_ONLY","Driver access required.");
 if(!valid(req.params.methodId))return fail(res,400,"INVALID_METHOD","Invalid payment method.");
 return upload.single("qr")(req,res,async err=>{
  if(err)return fail(res,400,"INVALID_QR_IMAGE","Upload a cropped PNG or JPEG under 1 MB.");
  try{
   const b=req.file?.buffer,m=req.file?.mimetype;
   const png=b?.length>=24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&m==="image/png";
   const jpg=b?.length>=4&&b[0]===255&&b[1]===216&&b.at(-2)===255&&b.at(-1)===217&&m==="image/jpeg";
   if(!png&&!jpg)return fail(res,400,"INVALID_QR_IMAGE","Upload a cropped PNG or JPEG.");
   const method=await Method.findOneAndUpdate({_id:req.params.methodId,driver:req.user._id,type:"upi",secretVersion:{$gte:1}},{$set:{qrImage:b,qrMime:m,qrReviewStatus:"pending",qrUploadedAt:new Date()}},{new:true});
   if(!method)return fail(res,404,"METHOD_NOT_FOUND","Saved secure UPI method not found.");
   return res.json({success:true,data:{methodId:String(method._id),qrReviewStatus:"pending",qrUploadedAt:method.qrUploadedAt,verified:false}});
  }catch(e){next(e);}
 });
};
exports.reviewDriverQr=async(req,res,next)=>{
 try{
  if(req.user?.role!=="admin")return fail(res,403,"ADMIN_ONLY","Admin access required.");
  if(!valid(req.params.driverId)||!valid(req.params.methodId))return fail(res,400,"INVALID_METHOD","Invalid payment method.");
  const m=await Method.findOne({_id:req.params.methodId,driver:req.params.driverId,type:"upi"}).select("+qrImage +qrMime");
  if(!m?.qrImage||!["image/jpeg","image/png"].includes(m.qrMime))return fail(res,404,"QR_UNAVAILABLE","No uploaded enrollment image.");
  res.setHeader("Cache-Control","private, no-store");res.setHeader("X-Content-Type-Options","nosniff");
  return res.type(m.qrMime).send(Buffer.from(m.qrImage));
 }catch(err){next(err);}
};
