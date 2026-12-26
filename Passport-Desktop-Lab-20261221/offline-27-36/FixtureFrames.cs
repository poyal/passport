                default:
                    var wanted=Hex("03000000000000000000");
                    Put16(wanted,6,W);Put16(wanted,8,H);
                    bool full=pixels==0||pixels==17;
                    wanted[1]=(byte)(full?0:1);
                    CheckRecord(b,Convert.ToHexString(wanted));
                    int n=pixels++;
                    if(mode=="clipboard"){Record(Hex("03000000"));break;}
                    if(mode=="excess"){Record(Hex("00000081"));break;}
                    if(mode=="outside"){Record(Hex("0000000100000000ffff000100000000"));break;}
                    if(mode=="partial"){Record(Hex("0000000100000000000100010000000000000000"));break;}
                    if(mode=="overlap"){Record(Hex("000000020000000000010001000000000000000000000000000100010000000000000000"));break;}
                    if(mode=="cut"){Record(Hex("0000000100000000000200020000000000000000"));break;}
                    if(full){
                        Record(Hex("00000002"));
                        Area(0,0,W,H/2,n);Area(0,H/2,W,H/2,n);
                    }else{
                        Record(Hex("00000001"));
                        Area((n*127)%(W-256),(n*83)%(H-128),256,128,n);
                    }
                    break;
            }
        }
        internal int W=1920,H=1080;
        void Area(int x,int y,int w,int h,int n){
            var hdr=new byte[12];Put16(hdr,0,x);Put16(hdr,2,y);Put16(hdr,4,w);Put16(hdr,6,h);
            Record(hdr);
            const int span=60000;
            for(int pos=0;pos<w*h;){
                int chunk=Math.Min(span/4,w*h-pos);
                var row=new byte[chunk*4];
                for(int j=0;j<chunk;j++,pos++){
                    int col=x+pos%w,line=y+pos/w;
                    row[j*4]=(byte)(col+line+n*7);
                    row[j*4+1]=(byte)(line+n*3);
                    row[j*4+2]=(byte)(col+n);
                }
                Record(row);Array.Clear(row);
            }
        }
