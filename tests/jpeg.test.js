'use strict';
// lib/jpeg.js (T636): the small JPEG decoder for a phone's album cover. The pictures below were made with Pillow
// (libjpeg) from known pixels: four flat quadrants, and a smooth ramp whose every pixel is a formula, each in 4:2:0,
// 4:2:2, 4:4:4, grey, with restart markers, and one progressive (not read here, said in words).
const assert = require('assert');
const Jpeg = require('../lib/jpeg');
const S = {
    quad420: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAXACUDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5forlP+E51b/n3tv++G/+Ko/4TnVv+fe2/wC+G/8Aiq9f/iWTxT/590v/AAav8j+5/wDiavwj/wCftb/wU/8AM+svgZ/ySzS/+2//AKPkrra+pP8Aglr/AME5/gl+0h+wj4F+NHjjxT4qtdU1n+0/tVvpV9bR26+Tql3AuxZLd2GViUnLHknoOB9A/wDDnf8AZm/6Hnx3/wCDOy/+RK/CM48N+J8vzbEYWtGPPTnOLtJNXjJp/ij/ACD8S/DXijjHxHzrP8ujB4fGYvE16blJRk6datOpC66Plkrro9D82qK/SX/hzv8Aszf9Dz47/wDBnZf/ACJRXnf6hcQfyx/8CPiP+IJcdfyU/wDwNf5H88VFFFf7Un7of0M/8ENP+UWnwu/7jf8A6e7+vrOiiv8AO7jb/ks8y/7CK3/pyR+m4D/caX+GP5IKKKK+YOs//9k=',
    quad444: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAXACUDAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5fr8TP9eAoA+h/gZ/ySzS/wDtv/6Pkr5XMv8AfZ/L8kf4D/TX/wCUm8+/7lf/AFCwx1tcJ/K4UAfEH/Cc6t/z723/AHw3/wAVX+n/APxKf4df9BWL/wDA6P8A8oP9fv8AicLxM/6BMH/4Lrf/ADQH/Cc6t/z723/fDf8AxVH/ABKf4df9BWL/APA6P/ygP+JwvEz/AKBMH/4Lrf8AzQfsH/wS1/4Jz/BL9pD9hHwL8aPHHinxVa6prP8Aaf2q30q+to7dfJ1S7gXYslu7DKxKTljyT0HA/lzxF8IOGuHeMsVl2GrVnCHJZylBv3qcJO9qaW7fTY/mvj/hPLvGbi7E8Y53OdPFYrk540Wo017KnCjHlU41JK8acW7zfvNtWVkvoH/hzv8Aszf9Dz47/wDBnZf/ACJXxP8AxDrJP+flT74//IHx3/EA+D/+f9f/AMCp/wDyoP8Ahzv+zN/0PPjv/wAGdl/8iUf8Q6yT/n5U++P/AMgH/EA+D/8An/X/APAqf/yo/nir/XY9cKAP6Gf+CGn/ACi0+F3/AHG//T3f1/CvjJ/ycjHf9wv/AEzTP0LI/wDkV0/n/wClM+s6/MT1goA//9k=',
    quad422: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAXACUDASEAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5for8TP8AXg+h/gZ/ySzS/wDtv/6Pkrra+OxX+8z9X+Z/zZ+Ov/J7uKP+xjjf/UmqFFYH5WfEH/Cc6t/z723/AHw3/wAVR/wnOrf8+9t/3w3/AMVX+n//ABKf4df9BWL/APA6P/yg/wBfv+JwvEz/AKBMH/4Lrf8AzQfsH/wS1/4Jz/BL9pD9hHwL8aPHHinxVa6prP8Aaf2q30q+to7dfJ1S7gXYslu7DKxKTljyT0HA+gf+HO/7M3/Q8+O//BnZf/IlfyDxN4W8P5ZxHjcHSq1XGlVqQTcoXtGbSvaCV7LWyXofynxF4V8Pcb8QYziPHVasa+Nq1MRUjCUFBTrTdSSgpQlJRUpNRUpSaVryb1D/AIc7/szf9Dz47/8ABnZf/IlFeJ/xDrJP+flT74//ACB43/EA+D/+f9f/AMCp/wDyo/nior/XY9c/oZ/4Iaf8otPhd/3G/wD0939fWdf53cbf8lnmX/YRW/8ATkj9NwH+40v8MfyQUV8wdZ//2Q==',
    grad420: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD4ytdF/wBmtO00Xp8lbtrof+xWlaaH0+Sv7nzbH76n5nk2Z7amFa6J0+StK00Xp8lb1ponT5K07TQxgfJX5jm2P31P1rJc021MG00Xp8tadronT5a3bTQ+QNlaVponT5K/Mc2x611P1nJcz21MK00Xp8tadpovT5K3bTQx/crTtND5HyV+Y5tj99T9ayXM9tTy200Mf3P0rTtNCGR8v6Vu2uhnrt/StK00Pp8n6V/Wmb4/fU/yuybNNtTCtNDAx8v6VpWmiDj5f0retdDzj5K0rTQuB8v6V+Y5tmG+p+s5Lmm2phWmhjI+T9K0rXQ+ny/pW9aaGePl/StO00T/AGf0r8xzbMN9T9ayXNNtTBtNE6fJWnaaGMg7P0rdtNCOPu/pWlaaGcgbP0r8xzbH76n61kuabanl1pomf4K0rTQzn7lb1roh/uVp2miHj5P0r+tM2zDfU/yuybNNtTBtND6fJWnaaJ0+St210QnHyfpWlaaGcD93+lfmObY966n6zkuabamFaaHyPkrStdDPHyVvWmiHj93+ladpoh/uV+Y5tj99T9ayXNNtTBtNE6fJWnaaHyPkrdtNDOP9X+laVpoh/ufpX5hm2Yb6n6zkuZ7an//Z',
    grad444rst: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAwAEADAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/90ABAAC/9oADAMBAAIRAxEAPwD4ytdF/wBmv9CcXiNz8uweK2NO00Xp8lfL4uufW4LFH//Q+V7XROnyV/XWLxG50YLEmlaaL0+SvmMXiD67BYrY/9H58tNF6fLX7bi8QfsWCxOxp2uidPlr5fF1z63BYnY//9LyG00Xp8te9i8Qf13gsSadpovT5K+YxeI3PrsFitUf/9P5itdD/wBiv7uxeI3PwzB4q1jStND6fJXzGMxB9bgsVsf/1PB7TROnyV/T+LxB4uDxWxp2mhjA+SvmMXiD63BYrY//1fLLTQ+QNlfqOMxB+gYLFao0rTROnyV8xi8RufW4LFbH/9bkbTQx/cq8XiD+mcFijTtND5HyV8xi8RufW4LFbH//1/ErTQx/c/Sv7SxeI3P5qwWKvY07TQhkfL+lfMYzEH1mCxR//9Dze00MDHy/pX9C4vEbnweCxWxpWmiDj5f0r5fF4g+twWK2P//R5y00MZHyfpX22LxB72CxWxpWuh9Pl/SvmMXiD63B4rY//9J1ponT5K8fGYg/d8FijTtNDGQdn6V8xi8RufW4LFbH/9PgrXQz12/pX9b4zEbn8kYPFGlaaH0+T9K+YxmIPrMFitj/1Me10POPkr9pxeIPyHBYrY0rTQuB8v6V8xi8QfW4LFbH/9W7aaGePl/SvbxeIMsFitjTtNE/2f0r5fF4jc+twWK2P//W7K00I4+7+lfGYzEH6rgsUaVpoZyBs/SvmMXiNz63BYrY/9elaaJn+Cv6dxeI3P4lwWK2NK00M5+5Xy+LxB9bgsUf/9DYtND6fJX6di8Rufz/AILFbGnaaJ0+SvmMZiD63BYrY//R7200PkfJRi8QfMYLFbGla6GePkr5jF4g+twWK2P/0vYrTROnyV+YYzEH2eCxWxp2mh8j5K+ZxeI3PrcFitj/0+jtdEP9yv6BxeI3P4DweK2NO00Q8fJ+lfMYvEbn1uCxW2p//9T0i10QnHyfpX2eLxB/LmCxWxpWmhnA/d/pXy+LxB9bgsVsf//V9ttNEPH7v9K8TF4hH5tgsVqjTtNEP9yvl8XiNz63BYo//9b6StNDOP8AV/pX4rjMQehgsUaVpoh/ufpXzGLxG59bgsVsf//Z',
    grad420rst: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/90ABAAE/9oADAMBAAIRAxEAPwD4ytdF/wBmtO00Xp8lbtrof+xWlaaH0+Sv7nzbH76n5nk2Z7amFa6J0+StK00Xp8lb1ponT5K07TQxgfJX5jm2P31P1rJc021MG00Xp8tadronT5a3bTQ+QNlaVponT5K/Mc2x611P1nJcz21MK00Xp8tadpovT5K3bTQx/crTtND5HyV+Y5tj99T9ayXM9tT/0PErTQx/c/StO00IZHy/pW7a6Geu39K0rTQ+nyfpX9Y5vj99T+b8mzTbUwrTQwMfL+laVpog4+X9K3rXQ84+StK00LgfL+lfmObZhvqfrOS5ptqYVpoYyPk/StK10Pp8v6VvWmhnj5f0rTtNE/2f0r8xzbMN9T9ayXNNtTBtNE6fJWnaaGMg7P0rdtNCOPu/pWlaaGcgbP0r8xzbH76n61kuaban/9GlaaJn+CtK00M5+5W9a6If7ladpoh4+T9K/e82zDfU/ivJs021MG00Pp8ladponT5K3bXRCcfJ+laVpoZwP3f6V+Y5tj3rqfrOS5ptqYVpofI+StK10M8fJW9aaIeP3f6Vp2miH+5X5jm2P31P1rJc021MG00Tp8ladpofI+St200M4/1f6VpWmiH+5+lfmGbZhvqfrOS5ntqf/9k=',
    grey: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/wAALCAATACkBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APlnTvhxnGYPzFb2n/Djpi3/ACrd074cYx/o+a3dO+HHTMH5it3T/hxnH7itD/hW4/54D8qg0/4cHgC3/wDHa3dP+G+AP9H/AErd074b5wfs/wClbun/AA4zgfZ/zWt7T/hxjH+j4/CtD/hXLf8APD9K5rTdPsuP9HWt2w06yBGLZa3bDT7LA/0Za3tN0+yOP9HWtzTtPsgR/o61pf2fZf8APutf/9k=',
    progressive: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wgARCAAXACUDASIAAhEBAxEB/8QAGAABAQADAAAAAAAAAAAAAAAAAAYEBwj/xAAZAQACAwEAAAAAAAAAAAAAAAADBwQFBgj/2gAMAwEAAhADEAAAAYlgpDNu8+3q8ugNOtxA1vJY6O03Wd2KS6CET//EAB0QAAEDBQEAAAAAAAAAAAAAAAQABhABBRMWNDb/2gAIAQEAAQUCgHljPVZ6prNwa5WLTg1pwcsby0f/xAAgEQABAgYDAQAAAAAAAAAAAAABAgQAAwUQMlEVFpFx/9oACAEDAQE/Ae103Z8ip01w8fT3MrFalKHwkmOEd6HtpeAt/8QAIhEAAQIDCQAAAAAAAAAAAAAAAwECAAUQBBQWMTRRcpGx/9oACAECAQE/AcMTDZO4NLTjI5js0WLgalt1ReS+0//EACMQAAEDAgUFAAAAAAAAAAAAAAEAAgMEEBEzQZLREjJRgrL/2gAIAQEABj8Csy+i0VNUSPlD39WIaRh3EeFmT7hwsyfcOL0Xv9uv/8QAHBAAAAYDAAAAAAAAAAAAAAAAAAEQIWGxMEFR/9oACAEBAAE/IUv2awhCDB9JGbhuYGbMr//aAAwDAQACAAMAAAAQ85yBd8//xAAcEQEAAgEFAAAAAAAAAAAAAAABEBEAIUGhsfH/2gAIAQMBAT8Q9fggDZDTTLNmk0nHBOo//8QAHhEBAAECBwAAAAAAAAAAAAAAAQAQESFBUWGR8PH/2gAIAQIBAT8Q8VAoLgccxszZOadjqp//xAAdEAABAwUBAAAAAAAAAAAAAAABABEhIDAx0fFB/9oACAEBAAE/EKRuMdrjHaiPeONTAjA+mXsOHGn/2Q=='
};
const buf = (k) => Buffer.from(S[k], 'base64');
const px = (img, x, y) => { const i = (y * img.w + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]; };
const near = (a, b, tol, what) => { for (let i = 0; i < 3; i++) assert.ok(Math.abs(a[i] - b[i]) <= tol, what + ': ' + a + ' against ' + b); };

// flat quadrants: the middle of each comes back as it was drawn, the picture its own size, opaque
['quad420', 'quad422', 'quad444'].forEach((k) => {
    const img = Jpeg.decode(buf(k));
    assert.ok(!img.error, k + ': ' + img.error);
    assert.strictEqual(img.w, 37); assert.strictEqual(img.h, 23);
    assert.strictEqual(img.data.length, 37 * 23 * 4);
    near(px(img, 6, 4), [220, 30, 40], 6, k + ' red');
    near(px(img, 30, 4), [30, 200, 60], 6, k + ' green');
    near(px(img, 6, 18), [40, 60, 210], 6, k + ' blue');
    near(px(img, 30, 18), [250, 250, 250], 6, k + ' white');
    assert.strictEqual(px(img, 36, 22)[3], 255, k + ' opaque');
});

// the ramp: every pixel against its formula, on average within 2 steps and nowhere far off
const ramp = (x, y, w, h) => [40 + 160 * x / (w - 1), 60 + 120 * y / (h - 1), 200 - 100 * x / (w - 1)].map((v) => Math.floor(v));
['grad420', 'grad444rst', 'grad420rst'].forEach((k) => {
    const img = Jpeg.decode(buf(k));
    assert.ok(!img.error, k + ': ' + img.error);
    assert.strictEqual(img.w, 64); assert.strictEqual(img.h, 48);
    let sum = 0, worst = 0;
    for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) {
        const p = px(img, x, y), r = ramp(x, y, 64, 48);
        for (let i = 0; i < 3; i++) { const d = Math.abs(p[i] - r[i]); sum += d; worst = Math.max(worst, d); }
    }
    assert.ok(sum / (64 * 48 * 3) < 2, k + ' mean off by ' + (sum / (64 * 48 * 3)).toFixed(2));
    assert.ok(worst <= 12, k + ' worst off by ' + worst);
});
assert.ok(buf('grad444rst').indexOf(Buffer.from([0xff, 0xd0])) > 0 && buf('grad420rst').indexOf(Buffer.from([0xff, 0xd0])) > 0, 'the restart samples hold RST markers');

// grey: one component, the three colours equal, the ramp's grey
const g = Jpeg.decode(buf('grey'));
assert.ok(!g.error, g.error);
assert.strictEqual(g.w, 41); assert.strictEqual(g.h, 19);
const gp = px(g, 20, 9), gr = ramp(20, 9, 41, 19), want = Math.round(0.299 * gr[0] + 0.587 * gr[1] + 0.114 * gr[2]);
assert.ok(gp[0] === gp[1] && gp[1] === gp[2], 'grey stays grey');
assert.ok(Math.abs(gp[0] - want) <= 4, 'grey value ' + gp[0] + ' against ' + want);

// shrunk to a sleeve: the longest side is max, each pixel the mean of what it covers, the quadrants still there
const s = Jpeg.decode(buf('quad444'), { max: 10 });
assert.strictEqual(s.w, 10); assert.strictEqual(s.h, 6);
near(px(s, 1, 1), [220, 30, 40], 8, 'shrunk red');
near(px(s, 8, 4), [250, 250, 250], 8, 'shrunk white');
const same = Jpeg.decode(buf('quad444'), { max: 400 });
assert.strictEqual(same.w, 37, 'never made larger');

// what it does not read comes back in words, never a throw
assert.ok(/progressive/.test(Jpeg.decode(buf('progressive')).error), 'progressive: said');
assert.ok(/not a JPEG/.test(Jpeg.decode(Buffer.from('not a picture')).error), 'not a JPEG');
assert.ok(/not a JPEG/.test(Jpeg.decode(null).error), 'nothing');
assert.ok(/too large/.test(Jpeg.decode(buf('grad420'), { maxPixels: 1000 }).error), 'too large before decoding');
const full = buf('grad420');
for (let cut = 4; cut < full.length; cut += 97) {
    const r = Jpeg.decode(full.slice(0, cut));
    assert.ok(r.error || (r.w === 64 && r.data.length === 64 * 48 * 4), 'cut at ' + cut + ': an error or a whole picture');
}
const bad = Buffer.from(full); for (let i = 700; i < 760; i++) bad[i] = (bad[i] * 31 + i) & 0xff;
const rb = Jpeg.decode(bad);
assert.ok(rb.error || rb.w === 64, 'damaged data: an error or a picture, never a throw');
console.log('ok   jpeg: 4:2:0, 4:2:2, 4:4:4, grey, restart markers, shrink to a sleeve, progressive and damaged in words');
