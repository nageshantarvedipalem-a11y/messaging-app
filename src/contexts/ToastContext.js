import React,{useContext,createContext} from 'react'
import {ToastContainer,toast } from 'react-toastify';
import { isNetworkError } from '../services/net';


const toastContext = createContext(null);

const ToastService = ({children}) => {
  // Same text twice in a row shows once (e.g. "call ended" from several events)
  const notifySuccess = (message) => toast.success(message, {
    toastId: `ok:${message}`,
    position: "top-center",
    autoClose: 3000,
    hideProgressBar: true,
    closeOnClick: true,
    closeButton:false,
    pauseOnHover: false,
    style: { backgroundColor: '#333', color: '#fff' }


  });
  
  const notifyWarning = (message) => toast.warning(message, {
    position: "top-center",
    autoClose: 3000,
    hideProgressBar: true,
    closeOnClick: true,
    pauseOnHover: false,
    closeButton:false,
    style: { backgroundColor: '#333', color: '#fff' }

  });
  
  // "Failed to fetch" and similar become one friendly toast that never stacks
  // (the "Connecting…" bar already shows the server is unreachable)
  const notifyError = (message) => isNetworkError(message && message.message ? message.message : message)
    ? toast.error("No connection. Check your internet and try again.", {
        toastId: "network-error",
        position: "top-center",
        autoClose: 3000,
        hideProgressBar: true,
        closeOnClick: true,
        pauseOnHover: false,
        closeButton: false,
        style: { backgroundColor: '#333', color: '#fff' },
      })
    : toast.error(String(message && message.message ? message.message : message), {
    position: "top-center",
    autoClose: 3000,
    hideProgressBar: true,
    closeOnClick: true,
    pauseOnHover: false,
    closeButton:false,
    style: { backgroundColor: '#333', color: '#fff' }

  });
  
  return (
    <toastContext.Provider value={{notifySuccess,notifyWarning,notifyError}}>
        {children}
       
    </toastContext.Provider>
  )
}

export default ToastService

export const useToast = () =>{
    return useContext(toastContext)
}
